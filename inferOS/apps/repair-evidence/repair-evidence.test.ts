import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { at, before, commits, fix, opened, postMerge, savedTwice, scenes, start, verified, verify, type SceneName } from './examples.ts'
import { renderHandoff } from './handoff.ts'
import { assess } from './judge.ts'
import { openLedger } from './ledger.ts'
import { receipt, type Receipt } from './records.ts'

const folders: string[] = []
function newLedger() {
  const folder = mkdtempSync(join(tmpdir(), 'repair-evidence-'))
  folders.push(folder)
  return join(folder, 'ledger.sqlite')
}
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

/** Opens the file again for every record, as a restarted process would. Returns the last answer. */
function put(path: string, records: readonly unknown[], now = at(1000)) {
  let last: unknown
  for (const record of records) {
    const ledger = openLedger(path)
    try { last = ledger.append(record, new Date(now)) } finally { ledger.close() }
  }
  return last
}
function read(path: string) {
  const ledger = openLedger(path)
  try { return ledger.read(opened.caseId) } finally { ledger.close() }
}
function judge(records: readonly Receipt[], now = at(20), head?: string) {
  const path = newLedger()
  put(path, records)
  return assess(read(path), { now: new Date(now), head })
}
const last = (records: readonly unknown[], now?: string) => put(newLedger(), records, now)
const refused = (reason: string) => ({ status: 'refused', reason })

const first = [opened, before, start('fix-1', 3), fix('fix-1', 3, commits.first, commits.regression)]
const passed = [...first, verify('verify-1', 6, commits.first)]
const corrected = scenes.corrected.records

describe('the life of one case', () => {
  it.each([
    ['incomplete', 'awaiting-fix', 'failed', 1], ['corrected', 'verified', 'passed', 2],
    ['merged', 'closed', 'passed', 2], ['recurrence', 'reopened', 'passed', 2],
    ['exhausted', 'paused', 'failed', 3], ['protected', 'needs-review', 'passed', 1],
    ['stale', 'awaiting-verification', 'stale', 2], ['unavailable', 'awaiting-verification', 'unavailable', 2],
  ] satisfies [SceneName, string, string, number][])('%s ends %s', (name, status, verification, attempts) => {
    const { records, now, head } = scenes[name]
    expect(judge(records, now, head)).toMatchObject({ status, verification, budget: { attempts } })
  })

  it('names what each step waits for', () => {
    expect(judge([opened]).status).toBe('awaiting-before-test')
    expect(judge([opened, before]).status).toBe('awaiting-fix')
    expect(judge(first.slice(0, 3)).status).toBe('repairing')
    expect(judge(first).status).toBe('awaiting-verification')
  })

  it('reopens with the evidence and the owner', () => {
    expect(judge(scenes.recurrence.records)).toMatchObject({
      owner: 'draft-owner', recurrence: ['fixture://case-draft-1/merge-2'], mergedCommit: commits.merged,
    })
  })

  it('allows a repair of the merged revision after a recurrence, on the same budget', () => {
    const records = [...scenes.recurrence.records, start('fix-3', 52), fix('fix-3', 52, commits.third, commits.merged)]
    expect(judge(records, at(60))).toMatchObject({ status: 'awaiting-verification', budget: { attempts: 3 } })
  })

  it('keeps the merge unproven when the merged run is missing', () => {
    const run: Receipt = { ...postMerge('merge-1', 30), outcome: { status: 'unavailable', reason: 'The runner was busy' } }
    expect(judge([...corrected, run])).toMatchObject({ status: 'merged-unproven', postMerge: 'unavailable' })
  })

  it('returns a different symptom to triage before any repair', () => {
    const different: Receipt = { ...before, outcome: { status: 'observed', observed: opened.expected } }
    expect(judge([opened, different]).status).toBe('triage')
    expect(last([opened, different, start('fix-1', 3)])).toEqual(refused('not-reproduced'))
  })
})

describe('the verifier', () => {
  const check = (outcome: Parameters<typeof verify>[3]) => judge([...first, verify('verify-1', 6, commits.first, outcome)])

  it('fails a repair that only looks right on the page', () => {
    expect(check({ ...verified, repair: [savedTwice, savedTwice] }))
      .toMatchObject({ verification: 'failed', reasons: ['repair: stored value, revision or writes differ'] })
  })
  it('fails a repair that is stored but not shown', () => {
    expect(check({ ...verified, repair: [{ ...opened.expected, visible: 'Nothing' }, opened.expected] }).reasons)
      .toEqual(['repair: visible result differs'])
  })
  it('fails when the second replay differs', () => {
    expect(check({ ...verified, repair: [opened.expected, opened.observed] }).verification).toBe('failed')
  })
  it('fails when a denied action now works', () => {
    const neighbors = verified.neighbors.map((row) => row.id === 'save-without-permission' ? { ...row, observed: opened.expected } : row)
    expect(check({ ...verified, neighbors })).toMatchObject({ verification: 'failed', status: 'awaiting-fix' })
  })
  it.each([
    ['a missing neighbor', { ...verified, neighbors: verified.neighbors.slice(1) }],
    ['a missing required check', { ...verified, checks: verified.checks.slice(1) }],
    ['an unavailable required check', { ...verified, checks: [{ name: 'm0', result: 'unavailable' as const }, { name: 'm01', result: 'passed' as const }] }],
    ['a bad build that did not fail', { ...verified, candidate: opened.expected }],
    ['a broken healthy control', { ...verified, control: opened.observed }],
    ['a dirty worktree', { ...verified, clean: false }],
    ['an unavailable boundary check', { ...verified, boundary: 'unavailable' as const }],
    ['another diff', { ...verified, changedPaths: ['inferOS/apps/draft-screen/client.ts'] }],
  ])('reaches no verdict with %s', (_name, outcome) => {
    expect(check(outcome)).toMatchObject({ verification: 'unavailable', status: 'awaiting-verification', budget: { attempts: 1 } })
  })
  it('counts a failed required check and only reports an advisory one', () => {
    expect(check({ ...verified, checks: [{ name: 'm0', result: 'failed' }, { name: 'm01', result: 'passed' }] }).verification).toBe('failed')
    expect(check({ ...verified, checks: [...verified.checks.slice(0, 2), { name: 'timing', result: 'failed' }] }).verification).toBe('passed')
  })
  it('expires after 24 hours', () => {
    expect(judge(passed, at(7 + 1439)).verification).toBe('passed')
    expect(judge(passed, at(7 + 1440))).toMatchObject({ verification: 'stale', status: 'awaiting-verification' })
  })
  it.each([
    'packages/workshop-backend/src/auth/config.ts', 'inferOS/apps/draft-screen-other/a.ts', 'inferOS/apps/draft-screen/reload.test.ts',
  ])('asks for review when a repair touches %s', (path) => {
    const change = { changedPaths: [path] }
    expect(judge([...first.slice(0, 3), fix('fix-1', 3, commits.first, commits.regression, change),
      verify('verify-1', 6, commits.first, { ...verified, ...change })]).status).toBe('needs-review')
  })
  it('does not take a merge for the missing approval', () => {
    const merged = { ...postMerge('merge-1', 30), repairCommit: commits.first }
    expect(judge([...scenes.protected.records, merged])).toMatchObject({ status: 'needs-review', postMerge: 'passed' })
  })
})

describe('the budget', () => {
  const failed = (run: string, minute: number, commit: string) =>
    verify(run, minute, commit, { ...verified, repair: [savedTwice, savedTwice] })

  it('refuses a fourth attempt after a restart', () => {
    expect(last(scenes.exhausted.records)).toEqual(refused('budget-attempts'))
  })
  it('stops when the same failure comes back', () => {
    const records = [...first, failed('verify-1', 6, commits.first), start('fix-2', 8),
      fix('fix-2', 8, commits.second, commits.first), failed('verify-2', 11, commits.second)]
    expect(judge(records)).toMatchObject({ status: 'paused', budget: { stop: 'same-failure' } })
  })
  it('counts an attempt that crashed, and charges its time', () => {
    const crash: Receipt = { ...fix('fix-1', 3, commits.first, commits.regression), costUsd: null, outcome: { status: 'interrupted' } }
    expect(judge([opened, before, start('fix-1', 3), crash])).toMatchObject({
      status: 'awaiting-fix', budget: { attempts: 1, activeMs: 180_000, costUsd: 0.1, unknownCosts: 1 },
    })
  })
  it('charges an open attempt until now', () => {
    expect(judge(first.slice(0, 3), at(31)).status).toBe('repairing')
    expect(judge(first.slice(0, 3), at(32))).toMatchObject({ status: 'paused', budget: { stop: 'time' } })
  })
  it('does not count a pass that came after the time ran out', () => {
    const late = { ...verify('verify-1', 6, commits.first), finishedAt: at(33) }
    expect(judge([...first, late], at(34))).toMatchObject({ status: 'paused', budget: { activeMs: 1_800_000, stop: 'time' } })
    expect(last([...first, late, { ...postMerge('merge-1', 40), repairCommit: commits.first }])).toEqual(refused('not-verified'))
  })
  it('adds every known cost to one cap', () => {
    const capped = { ...opened, limits: { ...opened.limits, costUsd: 0.8 } }
    const records = [capped, ...first.slice(1), failed('verify-1', 6, commits.first)]
    expect(judge(records)).toMatchObject({ status: 'paused', budget: { costUsd: 0.8, stop: 'cost' } })
    expect(last([...records, start('fix-2', 8)])).toEqual(refused('budget-cost'))
  })
  it('does not rerun an unavailable verification past the cost cap', () => {
    const capped = { ...opened, limits: { ...opened.limits, costUsd: 0.8 } }
    const records = [capped, ...first.slice(1), verify('verify-1', 6, commits.first, { status: 'unavailable', reason: 'No runner' })]
    expect(judge(records)).toMatchObject({ status: 'paused', budget: { stop: 'cost' } })
    expect(last([...records, verify('verify-2', 8, commits.first)])).toEqual(refused('budget-cost'))
  })
  it('lets limits be lowered and never raised', () => {
    const limited = (limits: object) => receipt.safeParse({ ...opened, limits: { ...opened.limits, ...limits } }).success
    expect(limited({ attempts: 1, activeMs: 60_000, costUsd: null })).toBe(true)
    expect(limited({ attempts: 4 })).toBe(false)
    expect(limited({ activeMs: 1_800_001 })).toBe(false)
  })
  it.each([
    ['nothing in common', { candidateCommit: commits.third, rootReference: 'other-thread', linearId: 'FAC-1' }, { status: 'recorded' }],
    ['the same issue', { candidateCommit: commits.third, rootReference: 'other-thread' }, refused('known-case')],
    ['the same thread', { candidateCommit: commits.third, linearId: 'FAC-1' }, refused('known-case')],
    ['the same failing build and test', { rootReference: 'other-thread', linearId: 'FAC-1' }, refused('known-case')],
  ])('answers a renamed case with %s', (_name, change, answer) => {
    expect(last([opened, { ...opened, caseId: 'case-renamed', runId: 'reproduce-2', ...change }])).toEqual(answer)
  })
})

describe('what the ledger accepts', () => {
  it('records a redelivery once and refuses other content under the same key', () => {
    const path = newLedger()
    expect(put(path, [...first, ...first.slice(3)])).toEqual({ status: 'duplicate' })
    expect(put(path, [start('fix-1', 4)])).toEqual(refused('conflicting-redelivery'))
    expect(read(path)).toHaveLength(4)
  })
  it('recognizes a redelivery after the case moved on', () => {
    expect(last([...scenes.merged.records, start('fix-1', 3)])).toEqual({ status: 'duplicate' })
    expect(last([...scenes.merged.records, opened])).toEqual({ status: 'duplicate' })
  })
  it.each(['jobId', 'baseCommit', 'candidateCommit', 'testFingerprint', 'fixtureFingerprint'] as const)('refuses another %s', (key) => {
    const value = key === 'jobId' ? 'job-2' : '9'.repeat(key.endsWith('Commit') ? 40 : 64)
    expect(last([...first, { ...verify('verify-1', 6, commits.first), [key]: value }])).toEqual(refused(`different-${key}`))
  })
  it.each([
    ['the repairer', { id: 'repair-agent' }, 'not-independent'],
    ['the repair session', { session: 'repair-session' }, 'not-independent'],
    ['the repair worktree', { worktree: 'repair-tree' }, 'not-independent'],
    ['edit access', { access: 'edit' as const }, 'wrong-role'],
    ['the repair role', { role: 'repairer' as const }, 'wrong-role'],
  ])('refuses a check by %s, before and after the merge', (_name, change, reason) => {
    const check = verify('verify-1', 6, commits.first)
    expect(last([...first, { ...check, actor: { ...check.actor, ...change } }])).toEqual(refused(reason))
    const merge = postMerge('merge-1', 30)
    expect(last([...corrected, { ...merge, actor: { ...merge.actor, ...change } }])).toEqual(refused(reason))
  })
  it('refuses a repair by an earlier verifier', () => {
    const next = start('fix-2', 8)
    expect(last([...scenes.incomplete.records, { ...next, actor: { ...next.actor, id: 'verify-agent' } }])).toEqual(refused('not-independent'))
  })
  it('refuses a superseded, reused, future or overlapping run', () => {
    const second = corrected.slice(0, -1)
    expect(last([...second, verify('verify-2', 11, commits.first)])).toEqual(refused('stale-revision'))
    expect(last([...second, verify('verify-1', 11, commits.second)])).toEqual(refused('conflicting-redelivery'))
    expect(last([...first, verify('fix-1', 6, commits.first)])).toEqual(refused('reused-run'))
    expect(last([...first, verify('verify-1', 6, commits.first)], at(6))).toEqual(refused('future-time'))
    expect(last([...first, verify('verify-1', 4, commits.first)])).toEqual(refused('out-of-order'))
  })
  it('refuses steps that skip the evidence before them', () => {
    expect(last([before])).toEqual(refused('unknown-case'))
    expect(last([opened, start('fix-1', 3)])).toEqual(refused('not-reproduced'))
    expect(last([opened, before, fix('fix-1', 3, commits.first, commits.regression)])).toEqual(refused('no-open-attempt'))
    expect(last([opened, before, verify('verify-1', 6, commits.first)])).toEqual(refused('no-repair'))
    expect(last([...first, start('fix-2', 8)])).toEqual(refused('verification-pending'))
    expect(last([...first, { ...postMerge('merge-1', 30), repairCommit: commits.first }])).toEqual(refused('not-verified'))
    expect(last([...scenes.incomplete.records, verify('verify-2', 11, commits.first)])).toEqual(refused('repair-already-failed'))
    expect(last([...scenes.merged.records, start('fix-3', 32)])).toEqual(refused('already-merged'))
  })
  it.each([commits.healthy, commits.faulty, commits.regression])('refuses build %s as a repair', (commit) => {
    expect(last([...first.slice(0, 3), fix('fix-1', 3, commit, commits.regression)])).toEqual(refused('not-a-new-repair'))
  })
  it('refuses the healthy tree as a repair, and a repair without its failing checkpoint', () => {
    const open = first.slice(0, 3)
    expect(last([...open, fix('fix-1', 3, commits.first, commits.regression, { repairTree: opened.baseTree })])).toEqual(refused('not-a-new-repair'))
    expect(last([...open, fix('fix-1', 3, commits.first, commits.faulty)])).toEqual(refused('wrong-parent'))
    expect(last([opened, { ...before, parentCommit: commits.healthy }])).toEqual(refused('wrong-parent'))
  })
  it('refuses a merged run on an earlier build or from before the proof', () => {
    const merge = postMerge('merge-1', 30)
    expect(last([...corrected, { ...merge, mergedCommit: commits.faulty }])).toEqual(refused('not-the-merged-build'))
    expect(last([...corrected, { ...merge, mergedAt: at(5) }])).toEqual(refused('merged-before-proof'))
  })
  it('opens only a confirmed case with a difference to fix and both kinds of neighbor', () => {
    const opens = (change: object) => receipt.safeParse({ ...opened, ...change }).success
    expect(opens({})).toBe(true)
    expect(opens({ confirmation: 'suspected' })).toBe(false)
    expect(opens({ observed: opened.expected })).toBe(false)
    expect(opens({ neighbors: opened.neighbors.slice(0, 1) })).toBe(false)
  })
  it.each(['mail ann at ann@example.com', 'see https://example.com', 'home/someone/file', 'password hunter', 'abcdefghijklmnopqrstuvwxyz', 'two\nlines', '<b>', '`code`'])(
    'refuses private or active text: %s', (symptom) => {
      expect(receipt.safeParse({ ...opened, symptom }).success).toBe(false)
    })
  it('cannot be edited or cleared with SQL', () => {
    const path = newLedger()
    put(path, first)
    const db = new DatabaseSync(path)
    expect(() => db.exec('DELETE FROM records')).toThrow('append only')
    expect(() => db.exec("UPDATE records SET body = '{}'")).toThrow('append only')
    db.close()
  })
})

describe('the handoff', () => {
  const render = (name: SceneName, target: 'pr' | 'thread') => {
    const { records, now, head } = scenes[name]
    const path = newLedger()
    put(path, records)
    return renderHandoff(read(path), { now: new Date(now), head }, target)
  }
  it('gives the reviewer the cause, both values, the checks and the way back', () => {
    const text = render('corrected', 'pr')
    for (const part of ['Synthetic', 'FAC-572', commits.faulty, commits.second, 'The save handler wrote the body',
      'Site notes, first version', 'Site notes, second version', 'save-without-permission', 'timing: unavailable', 'Revert the repair commit',
      `Key: case-draft-1:verified:${commits.second}`, 'No approval is recorded here']) expect(text).toContain(part)
    expect(text).not.toContain('fixture-thread-1')
  })
  it('keeps the thread reply short and tied to its root', () => {
    const text = render('corrected', 'thread')
    expect(text).toContain('Root: fixture-thread-1')
    expect(text.length).toBeLessThan(render('corrected', 'pr').length)
  })
  it.each(['incomplete', 'exhausted', 'protected', 'stale', 'unavailable', 'recurrence'] as const)('does not call %s ready', (name) => {
    for (const target of ['pr', 'thread'] as const) expect(render(name, target)).toContain('Not ready')
  })
  it('says why work stopped and who owns it', () => {
    expect(render('exhausted', 'thread')).toContain('3 of 3 attempts')
    expect(render('recurrence', 'thread')).toContain('draft-owner')
  })
  it('shows the replay that failed, and which build it ran on', () => {
    expect(render('exhausted', 'thread')).toContain('| After, repair | No answer |')
    expect(render('recurrence', 'thread')).toContain('| After, merged | Site notes, second version | Site notes, first version |')
  })
  it('works before there is a repair', () => {
    expect(renderHandoff([opened], { now: new Date(at(1)) }, 'pr')).toContain('No repair yet')
  })
})

// Each call starts Node, which can take seconds on a busy machine.
describe('the command', { timeout: 60_000 }, () => {
  const cli = join(import.meta.dirname, 'cli.ts')
  const run = (args: string[], input = '') => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', input })
  const json = (text: string): unknown => JSON.parse(text)

  it('runs every scene to its expected end', () => {
    const demo = run(['demo'])
    expect(demo.status).toBe(0)
    expect(json(demo.stdout)).toMatchObject({ source: 'synthetic', matched: true })
  })
  it('reads supplied records, keeps the budget between processes and hands over', () => {
    const path = newLedger()
    const input = run(['example', 'exhausted']).stdout
    const recorded = run(['record', '--ledger', path], input)
    expect(recorded.status).toBe(1)
    expect(recorded.stdout).toContain('budget-attempts')
    expect(run(['record', '--ledger', path], input.split('\n').at(-2)).stdout).toContain('budget-attempts')
    const status = run(['status', '--ledger', path, '--case', opened.caseId])
    expect(status.status).toBe(1)
    expect(json(status.stdout)).toMatchObject({ status: 'paused', clock: 'system', headChecked: false })
    const handoff = run(['handoff', '--ledger', path, '--case', opened.caseId, '--target', 'thread'])
    expect(handoff.status).toBe(1)
    expect(handoff.stdout).toContain('Not ready')
  })
  it('exits 0 for a proof, and says when the clock was supplied', () => {
    const path = newLedger()
    run(['record', '--ledger', path], run(['example', 'corrected']).stdout)
    const status = (head: string) => run(['status', '--ledger', path, '--case', opened.caseId, '--at', at(20), '--head', head])
    expect(status(commits.second).status).toBe(0)
    expect(json(status(commits.second).stdout)).toMatchObject({ status: 'verified', clock: 'supplied', headChecked: true })
    expect(status(commits.third).status).toBe(2)
  })
  it('exits 2 without repeating a malformed record', () => {
    const bad = run(['record', '--ledger', newLedger()], JSON.stringify({ ...opened, symptom: 'private@example.com' }))
    expect(bad.status).toBe(2)
    expect(bad.stdout + bad.stderr).toContain('symptom')
    expect(bad.stdout + bad.stderr).not.toContain('private@example.com')
  })
  it('exits 2 when there is nothing to read', () => {
    const path = newLedger()
    expect(run(['record', '--ledger', path]).status).toBe(2)
    expect(run(['status', '--ledger', `${path}-none`, '--case', opened.caseId]).status).toBe(2)
    expect(run(['other']).status).toBe(2)
  })
})
