// Reads a decision that a person signed with an SSH key that no agent can use. It may arrive by any
// route, such as a pull request comment: only the signature counts. Imports no npm package, for CI.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Current, Decision, Scope } from '../../domains/change-approval/index.ts'

/** Ties a signature to this purpose, so one made for a commit or a login does not count. */
export const NAMESPACE = 'inferos-change-approval'
const HEADING = 'inferOS change decision v1'
const ARMOR_START = '-----BEGIN SSH SIGNATURE-----'
const ARMOR_END = '-----END SSH SIGNATURE-----'
export const VERDICTS = ['approve-once', 'request-changes', 'reject'] as const

/** What the person signs. */
export type Statement = Pick<Decision, 'verdict' | 'scope' | 'decidedAt' | 'reason'>

/** Both files come from the base commit, so a pull request cannot register its own key. */
export interface Register {
  /** In the ALLOWED SIGNERS format of `man ssh-keygen`. An empty file allows nobody. */
  allowedSigners: string
  /** Public keys that no longer count, one per line. */
  revokedKeys: string
}

export interface SignedDecision {
  decision: Decision
  authority: Current['authority']
}

/** Every field of a scope, in the order it is signed. */
export const listScope = (scope: Scope): [name: string, value: string][] => [
  ['action', scope.action], ['repository', scope.repository], ['pullRequest', String(scope.pullRequest)],
  ['baseBranch', scope.baseBranch], ['base', scope.base], ['head', scope.head],
  ['diffDigest', scope.diffDigest], ['policyDigest', scope.policyDigest],
]

/** The exact text to sign: one line per value, always in this order. */
export function formatStatement({ verdict, scope, decidedAt, reason }: Statement): string {
  const lines = [['verdict', verdict], ...listScope(scope), ['decidedAt', decidedAt], ['reason', reason]]
  if (lines.some(([, value = '']) => value.trim() === '' || /\p{Cc}/u.test(value))) {
    throw new Error('every value has to be one line of text')
  }
  return `${HEADING}\n${lines.map(([name, value]) => `${name}: ${value}`).join('\n')}\n`
}

/** Finds every statement in `text` that a signature follows. It checks none of them. */
export function findSigned(text: string): { statement: string; signature: string }[] {
  return text.replaceAll('\r\n', '\n').split(`${HEADING}\n`).slice(1).flatMap((part) => {
    const reason = part.indexOf('\nreason: ')
    const end = part.indexOf('\n', reason + 1)
    const start = part.indexOf(ARMOR_START, end)
    const stop = part.indexOf(ARMOR_END, start)
    if ([reason, end, start, stop].includes(-1)) return []
    return [{
      statement: `${HEADING}\n${part.slice(0, end + 1)}`,
      signature: `${part.slice(start, stop + ARMOR_END.length)}\n`,
    }]
  })
}

/** Reads a statement, or returns undefined if it is not exactly what `formatStatement` writes. */
export function parseStatement(text: string): Statement | undefined {
  const values = new Map(text.split('\n').slice(1).map((line): [string, string] => {
    const end = line.indexOf(': ')
    return end < 0 ? [line, ''] : [line.slice(0, end), line.slice(end + 2)]
  }))
  const value = (name: string) => values.get(name) ?? ''
  const verdict = VERDICTS.find((known) => known === value('verdict'))
  if (verdict === undefined) return undefined
  const scope: Scope = {
    action: value('action'), repository: value('repository'), pullRequest: Number(value('pullRequest')),
    baseBranch: value('baseBranch'), base: value('base'), head: value('head'),
    diffDigest: value('diffDigest'), policyDigest: value('policyDigest'),
  }
  const statement = { verdict, scope, decidedAt: value('decidedAt'), reason: value('reason') }
  try {
    return formatStatement(statement) === text ? statement : undefined
  } catch {
    return undefined
  }
}

/**
 * Checks a signed statement. Undefined means that nobody signed this text for this purpose, which is
 * no decision at all. Throws if the check itself could not run.
 */
export function readSignedDecision(text: string, signature: string, register: Register): SignedDecision | undefined {
  for (const file of [register.allowedSigners, register.revokedKeys]) {
    if (!existsSync(file)) throw new Error(`${file} is missing`)
  }
  const statement = parseStatement(text)
  if (statement === undefined) return undefined
  const folder = mkdtempSync(join(tmpdir(), 'inferos-signature-'))
  try {
    const file = join(folder, 'statement.sig')
    writeFileSync(file, signature)
    const check = (...args: string[]) => keygen(['-Y', ...args, '-s', file], text)
    if (check('check-novalidate', '-n', NAMESPACE) === undefined) return undefined

    const unproven = { ...statement, signer: 'unregistered key', actor: 'unknown' } as const
    const signer = check('find-principals', '-f', register.allowedSigners)?.split('\n')[0]?.trim()
    const verify = ['verify', '-n', NAMESPACE, '-f', register.allowedSigners, '-I', signer ?? ''] as const
    if (!signer || check(...verify) === undefined) return { decision: unproven, authority: 'unregistered' }

    const revoked = check(...verify, '-r', register.revokedKeys) === undefined
    return { decision: { ...statement, signer, actor: 'human' }, authority: revoked ? 'revoked' : 'active' }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/** Returns the output, or undefined when `ssh-keygen` says no. */
function keygen(args: readonly string[], input: string): string | undefined {
  const { status, stdout, error } = spawnSync('ssh-keygen', args, { input, encoding: 'utf8', timeout: 10_000 })
  if (error !== undefined || status === null) throw new Error('ssh-keygen could not run', { cause: error })
  return status === 0 ? stdout : undefined
}
