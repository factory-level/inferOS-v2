import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { decideRelease, type Scope } from '../../domains/change-approval/index.ts'
import { findSigned, formatStatement, parseStatement, readSignedDecision, type Statement } from './signature.ts'
import { createSigners, type Signers } from './signing-fixture.ts'

const scope: Scope = {
  repository: 'owner/repo', pullRequest: 7, action: 'merge', baseBranch: 'main',
  base: 'base-1', head: 'head-1', diffDigest: 'diff-1', policyDigest: 'policy-1',
}
const statement: Statement = {
  verdict: 'approve-once', scope, decidedAt: '2026-12-31T21:00:00Z', reason: 'Tests refuse the second user: yes',
}
const text = formatStatement(statement)

let signers: Signers
const at = (name: string) => join(signers.root, name)
const register = () => ({ allowedSigners: at('allowed'), revokedKeys: at('revoked') })
const sign = (message: string, key = 'person', namespace?: string) => signers.sign(message, key, namespace)

function release(message: string, signature: string, files = register()) {
  const signed = readSignedDecision(message, signature, files)
  return decideRelease({ id: 'request-1', scope }, signed?.decision, {
    scope, authority: signed?.authority ?? 'unknown', requiredChecks: { tests: 'passed' }, consumption: 'unused',
  })
}

beforeAll(() => {
  signers = createSigners({ person: '', agent: '', locked: 'made-up phrase' })
  signers.put('allowed', signers.registration('person'))
  signers.put('revoked', '')
  signers.put('revoked-person', `${signers.publicKey('person')}\n`)
  signers.put('empty', '# nobody yet\n')
})
afterAll(() => signers.remove())

describe('parseStatement', () => {
  it('reads back what was written', () => expect(parseStatement(text)).toEqual(statement))

  it.each([
    ['an extra line', `${text}head: head-2\n`],
    ['a repeated value', text.replace('head: head-1', 'head: head-2\nhead: head-1')],
    ['another version', text.replace('v1', 'v2')],
    ['an unknown verdict', text.replace('approve-once', 'approve')],
    ['a missing value', text.replace('diffDigest: diff-1\n', '')],
    ['a pull request that is no number', text.replace('pullRequest: 7', 'pullRequest: 07')],
  ])('refuses %s', (_, changed) => expect(parseStatement(changed)).toBeUndefined())

  it('does not write a value that spans lines', () => {
    expect(() => formatStatement({ ...statement, reason: 'fine\nhead: head-2' })).toThrow('one line')
  })
})

describe('findSigned', () => {
  it('finds each signed statement among other text, with either kind of line break', () => {
    const signature = sign(text)
    const comment = `Looks right.\n\`\`\`\n${text}${signature}\`\`\`\n`
    const found = { statement: text, signature }
    expect(findSigned(`${comment}\nAgain:\n${comment.replaceAll('\n', '\r\n')}`)).toEqual([found, found])
  })

  it.each([['no signature', text], ['no statement', 'approved'], ['half a signature', `${text}-----BEGIN SSH SIGNATURE-----\n`]])(
    'finds nothing with %s', (_, comment) => expect(findSigned(comment)).toEqual([]))
})

describe('a signed decision', () => {
  it('releases the change when a registered person signed this scope', () => {
    expect(readSignedDecision(text, sign(text), register())).toEqual({
      decision: { ...statement, signer: 'maintainer', actor: 'human' }, authority: 'active',
    })
    expect(release(text, sign(text))).toEqual({ release: true, operationId: 'request-1' })
  })

  it.each([
    ['a key that is not registered', () => release(text, sign(text, 'agent')), 'signer-unregistered'],
    ['an empty register', () => release(text, sign(text), { ...register(), allowedSigners: at('empty') }), 'signer-unregistered'],
    ['a revoked key', () => release(text, sign(text), { ...register(), revokedKeys: at('revoked-person') }), 'authority-revoked'],
    ['a signature for another purpose', () => release(text, sign(text, 'person', 'git')), 'no-decision'],
    ['text changed after signing', () => release(text.replace('head-1', 'head-2'), sign(text)), 'no-decision'],
    ['something that is not a signature', () => release(text, 'approve once'), 'no-decision'],
    ['a signed rejection', () => {
      const rejected = formatStatement({ ...statement, verdict: 'reject' })
      return release(rejected, sign(rejected))
    }, 'rejected'],
    ['a signature on an older head', () => {
      const older = formatStatement({ ...statement, scope: { ...scope, head: 'head-0' } })
      return release(older, sign(older))
    }, 'head-changed'],
  ])('refuses %s', (_, attempt, reason) => expect(attempt()).toEqual({ release: false, reason }))

  it('cannot be made without the passphrase', () => {
    expect(() => sign(text, 'locked')).toThrow()
  })

  it('throws when the check cannot run', () => {
    const signature = sign(text)
    expect(() => readSignedDecision(text, signature, { ...register(), allowedSigners: at('absent') })).toThrow('is missing')
    vi.stubEnv('PATH', at('no-programs'))
    try {
      expect(() => readSignedDecision(text, signature, register())).toThrow('could not run')
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
