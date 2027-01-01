import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { describeMerge, identify, REQUIRED_CHECKS } from './approval.ts'
import { EXIT } from './diff.ts'
import { createFixture, type Fixture } from './fixture.ts'
import { formatStatement, type Statement } from './signature.ts'
import { createSigners, type Signers } from './signing-fixture.ts'

const WORKFLOW = '.github/workflows/check.yml'
const SIGNERS = 'inferOS/tooling/protected-files/approvals/allowed-signers'
const REVOKED = 'inferOS/tooling/protected-files/approvals/revoked-keys'

let signers: Signers
beforeAll(() => { signers = createSigners({ person: '', agent: '' }) })
afterAll(() => signers.remove())

let fixture: Fixture
/** The tip of the target branch, and of the pull request that edits a protected file. */
let base: string
let head: string
let comments: string[]
let pull: { state: string; merged: boolean; labels: { name: string }[] }
let checks: { name: string; status: string; conclusion: string | null; app: { slug: string } }[]

/** Commits `change` on top of `from`, without leaving the target branch. */
function commitOn(from: string, change: () => void): string {
  fixture.git('checkout', '-q', '--detach', from)
  change()
  const commit = fixture.commit()
  fixture.git('checkout', '-q', 'target')
  return commit
}

/** Moves the target branch on, as a merge would. */
function land(path: string, content: string): void {
  fixture.put(path, content)
  base = fixture.commit()
}

beforeEach(() => {
  fixture = createFixture()
  fixture.git('checkout', '-q', '-b', 'target')
  fixture.put(REVOKED, '# none\n')
  land(SIGNERS, signers.registration('person'))
  head = commitOn(base, () => fixture.put(WORKFLOW, 'name: reviewed\n'))
  comments = []
  pull = { state: 'open', merged: false, labels: [] }
  checks = REQUIRED_CHECKS.map((name) => ({ name, status: 'completed', conclusion: 'success', app: { slug: 'github-actions' } }))
})
afterEach(() => fixture.remove())

const scopeOf = (pullRequest = 7) => describeMerge(fixture.root, { repository: 'owner/repo', pullRequest, baseBranch: 'main', base, head })

/** Comments with a signed decision about the pull request as it is now. */
function sign({ key = 'person', edit = (text: string) => text, ...over }: Partial<Statement> & { key?: string; edit?: (text: string) => string } = {}): void {
  const text = formatStatement({ verdict: 'approve-once', scope: scopeOf(), decidedAt: '2026-12-31T21:00:00Z', reason: 'Read it', ...over })
  comments.push(`${edit(text)}\n${signers.sign(text, key)}`)
}

/** Runs the command as the workflow does. `without` leaves out one of GitHub's answers. */
function check({ without = '', eventHead = head, env = process.env } = {}): { status: number | null; output: string } {
  const evidence = signers.root
  // GitHub does not move this commit when the target branch moves, so it must not be what counts.
  const target = { sha: fixture.base, ref: 'main', repo: { full_name: 'owner/repo' } }
  const live = { number: 7, ...pull, comments: comments.length, base: target, head: { sha: head, repo: { full_name: 'owner/repo' } } }
  const answers = {
    'event.json': { action: 'labeled', repository: { full_name: 'owner/repo' }, pull_request: { ...live, head: { ...live.head, sha: eventHead } } },
    'pull.json': live,
    'comments.json': [comments.map((body) => ({ body }))],
    'checks.json': [{ total_count: checks.length, check_runs: checks }],
  }
  for (const [name, answer] of Object.entries(answers)) signers.put(name, name === without ? 'not JSON' : JSON.stringify(answer))
  const { status, stdout, stderr } = spawnSync(process.execPath, [
    join(import.meta.dirname, 'cli.ts'), '--event', join(evidence, 'event.json'), '--evidence', evidence,
  ], { cwd: fixture.root, encoding: 'utf8', env })
  return { status, output: stdout + stderr }
}

const refused = (reason: string) => ({ status: EXIT.violation, output: expect.stringContaining(`valid approval: ${reason}.`) })
const incomplete = (reason: string) => ({ status: EXIT.incomplete, output: expect.stringContaining(reason) })

describe('a pull request with a protected change', () => {
  it('passes with a signature for exactly this change, and still lists it', () => {
    sign()
    expect(check()).toMatchObject({ status: EXIT.clean, output: expect.stringContaining(`${WORKFLOW} protected-checks`) })
    expect(check().output).toContain(identify(scopeOf()))
  })

  it('needs no signature when nothing in it is protected', () => {
    head = commitOn(base, () => fixture.put('inferOS/libs/a.ts', 'export const a = 2\n'))
    expect(check().status).toBe(EXIT.clean)
  })

  it.each<[string, () => void, string]>([
    ['nobody signed', () => undefined, 'no-decision'],
    ['it has only the label', () => { pull.labels = [{ name: 'protected-change-approved' }] }, 'no-decision'],
    ['a comment only says so', () => { comments = ['Approved by the maintainer'] }, 'no-decision'],
    ['the key is not registered', () => sign({ key: 'agent' }), 'signer-unregistered'],
    ['the statement was altered', () => sign({ edit: (text) => text.replace('Read it', 'Read all') }), 'no-decision'],
    ['the person rejected it', () => sign({ verdict: 'reject' }), 'rejected'],
    ['a rejection stands beside an approval', () => { sign({ verdict: 'reject' }); sign({ decidedAt: '2027-01-01T00:00:00Z' }) }, 'rejected'],
    ['the signature is for another pull request', () => sign({ scope: scopeOf(8) }), 'wrong-target'],
    ['a check failed', () => { sign(); checks = checks.map((run) => ({ ...run, conclusion: 'failure' })) }, 'check-failed'],
    ['a second check of that name failed', () => { sign(); checks.push(...checks.slice(0, 1).map((run) => ({ ...run, conclusion: 'failure' }))) }, 'check-failed'],
    ['a check still runs', () => { sign(); checks = checks.map((run) => ({ ...run, status: 'in_progress', conclusion: null })) }, 'check-pending'],
    ['a check never reported', () => { sign(); checks.pop() }, 'check-missing'],
    ['another app reported the check', () => { sign(); checks = checks.map((run) => ({ ...run, app: { slug: 'other' } })) }, 'check-missing'],
    ['it was merged already', () => { sign(); pull = { ...pull, state: 'closed', merged: true } }, 'already-consumed'],
  ])('fails when %s', (_, arrange, reason) => {
    arrange()
    expect(check()).toMatchObject(refused(reason))
  })

  it('fails after a push, and passes once that is signed', () => {
    sign()
    head = commitOn(head, () => fixture.put('inferOS/libs/a.ts', 'export const a = 3\n'))
    expect(check()).toMatchObject(refused('head-changed'))
    sign()
    expect(check().status).toBe(EXIT.clean)
  })

  it('fails after another merge, and passes once that is signed', () => {
    sign()
    land('other.txt', 'merged meanwhile\n')
    expect(check()).toMatchObject(refused('base-changed'))
    sign()
    expect(check().status).toBe(EXIT.clean)
  })

  it.each(['diffDigest', 'policyDigest'] as const)('fails when the signed %s is another one', (field) => {
    sign({ scope: { ...scopeOf(), [field]: 'other' } })
    expect(check()).toMatchObject(refused(field === 'diffDigest' ? 'diff-changed' : 'policy-changed'))
  })

  it('fails once the key is withdrawn', () => {
    land(REVOKED, `${signers.publicKey('person')}\n`)
    sign()
    expect(check()).toMatchObject(refused('authority-revoked'))
  })

  it('cannot register its own key', () => {
    head = commitOn(base, () => fixture.put(SIGNERS, signers.registration('agent')))
    sign({ key: 'agent' })
    expect(check()).toMatchObject(refused('signer-unregistered'))
    sign()
    expect(check().status).toBe(EXIT.clean)
  })

  it('is not hidden by a signature that does not count', () => {
    sign({ key: 'agent' })
    sign()
    expect(check().status).toBe(EXIT.clean)
  })
})

describe('evidence that is not available', () => {
  beforeEach(() => sign())

  it.each(['pull.json', 'comments.json', 'checks.json'])('is incomplete, not approved, without %s', (without) => {
    expect(check({ without }).status).toBe(EXIT.incomplete)
  })

  it('is incomplete without a list of signers', () => {
    fixture.git('rm', '-q', SIGNERS)
    base = fixture.commit()
    head = commitOn(base, () => fixture.put(WORKFLOW, 'name: again\n'))
    sign()
    expect(check()).toMatchObject(incomplete('allowed-signers'))
  })

  it('refuses everybody while the list is empty', () => {
    land(SIGNERS, '# nobody yet\n')
    head = commitOn(base, () => fixture.put(WORKFLOW, 'name: again\n'))
    sign()
    expect(check()).toMatchObject(refused('signer-unregistered'))
  })

  it('is incomplete without ssh-keygen', () => {
    const git = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
    signers.put('bin/git', `#!/bin/sh\nexec ${git} "$@"\n`)
    spawnSync('chmod', ['+x', join(signers.root, 'bin/git')])
    expect(check({ env: { ...process.env, PATH: join(signers.root, 'bin') } })).toMatchObject(incomplete('ssh-keygen could not run'))
  })

  it('is incomplete when the pull request has a newer commit than the run', () => {
    expect(check({ eventHead: base })).toMatchObject(incomplete('newer commit'))
  })

  it('is incomplete when it was closed without a merge', () => {
    pull.state = 'closed'
    expect(check()).toMatchObject(incomplete('not known'))
  })
})

it('prints a statement that the check accepts', () => {
  const { stdout } = spawnSync(process.execPath, [
    join(import.meta.dirname, 'statement-cli.ts'), '--pull', '7', '--head', head, '--base', base, '--github', 'owner/repo', '--reason', 'Read it',
  ], { cwd: fixture.root, encoding: 'utf8' })
  comments = [`${stdout}${signers.sign(stdout, 'person')}`]
  expect(check().status).toBe(EXIT.clean)
})
