import { expect, it } from 'vitest'
import { judge, overall, resultOf, run, settingGaps, type Claim, type Identity, type Kind, type Run } from './index.ts'

const candidate: Identity = { commit: 'a'.repeat(40), policy: 'p1', fixtures: 'f1', tools: 't1' }
const claim: Claim = {
  id: 'X', force: 'required', open: [],
  cases: [
    { id: 'good', kind: 'positive' }, { id: 'bad', kind: 'planted' },
    { id: 'fixed', kind: 'corrected' }, { id: 'gone', kind: 'unavailable' },
  ],
}
const make = (id: string, kind: Kind, over: Partial<Run> = {}): Run => ({
  at: '2026-12-31T10:00:00.000Z', case: id, kind, base: 'b'.repeat(40), ...candidate, expectedExit: 0, exit: 0,
  missing: [], observed: 'as expected', seconds: 1, attempts: 1, intervention: 'none', ...over,
})
const all = claim.cases.map(({ id, kind }) => make(id, kind))
const swap = (id: string, over: Partial<Run>) => all.map((item) => (item.case === id ? { ...item, ...over } : item))

it('passes only with all four kinds of evidence', () => {
  expect(judge(claim, all, candidate).verdict).toBe('pass')
  for (const { id } of claim.cases) {
    expect(judge(claim, all.filter((item) => item.case !== id), candidate)).toMatchObject({ verdict: 'pending', reasons: [`${id}: not run`] })
    const fewer = { ...claim, cases: claim.cases.filter((item) => item.id !== id) }
    expect(judge(fewer, all, candidate).verdict).toBe('pending')
  }
})

it.each([
  ['commit', 'c'.repeat(40)], ['policy', 'p2'], ['fixtures', 'f2'], ['tools', 't2'],
])('does not count a run with another %s, and says so', (part, value) => {
  expect(judge(claim, swap('bad', { [part]: value }), candidate)).toMatchObject({
    verdict: 'pending', reasons: [`bad: last run differs in ${part}`], historical: [{ case: 'bad' }],
  })
})

it('does not let an old failure or an old pass decide', () => {
  const old = { commit: 'c'.repeat(40) }
  expect(judge(claim, [make('bad', 'planted', { ...old, exit: 1 }), ...all], candidate).verdict).toBe('pass')
  expect(judge(claim, [...swap('bad', { exit: 1 }), make('bad', 'planted', old)], candidate).verdict).toBe('fail')
})

it('uses the newest run, in any order, so a failure after a pass counts', () => {
  const later = make('good', 'positive', { at: '2026-12-31T11:00:00.000Z', exit: 1 })
  expect(judge(claim, [later, ...all], candidate)).toMatchObject({ verdict: 'fail', reasons: ['good: failed, exit 1, expected 0'] })
})

it('never reads a run without a verdict as a pass or as a failure', () => {
  expect(judge(claim, swap('gone', { exit: null }), candidate).verdict).toBe('pending')
})

it.each([
  ['the expected exit and text', { expectedExit: 1, exit: 1 }, 'passed'],
  ['the expected exit for another reason', { expectedExit: 1, exit: 1, missing: ['the rule'] }, 'failed'],
  ['a mistake that got through', { expectedExit: 1, exit: 0 }, 'failed'],
  ['a tool that could not run', { expectedExit: 1, exit: 2 }, 'unverified'],
  ['a check that should not have run', { expectedExit: 2, exit: 2 }, 'passed'],
  ['a missing check that passed anyway', { expectedExit: 2, exit: 0 }, 'failed'],
  ['a command that was killed', { expectedExit: 0, exit: null }, 'unverified'],
])('works out the result of %s', (_, facts, expected) => {
  expect(resultOf(make('good', 'positive', facts))).toBe(expected)
})

it('stays pending while something is open, and fails even then', () => {
  const open = { ...claim, open: ['live settings not read'] }
  expect(judge(open, all, candidate)).toMatchObject({ verdict: 'pending', reasons: ['live settings not read'] })
  expect(judge(open, swap('bad', { exit: 1 }), candidate).verdict).toBe('fail')
})

it('decides a candidate by its required claims alone', () => {
  const required = (verdict: 'pass' | 'fail' | 'pending') => ({ force: 'required', verdict }) as const
  expect(overall([])).toBe('pending')
  expect(overall([{ force: 'advisory', verdict: 'pass' }])).toBe('pending')
  expect(overall([required('pass'), { force: 'experiment', verdict: 'fail' }])).toBe('pass')
  expect(overall([required('pass'), required('pending')])).toBe('pending')
  expect(overall([required('pending'), required('fail')])).toBe('fail')
})

it('refuses a record with a short commit, an unknown field or no intervention note', () => {
  const good = make('good', 'positive')
  expect(run.safeParse(good).success).toBe(true)
  for (const bad of [{ ...good, commit: 'aaaaaaa' }, { ...good, result: 'passed' }, { ...good, intervention: '' }]) {
    expect(run.safeParse(bad).success).toBe(false)
  }
})

it('lists each way around the branch rules', () => {
  const strict = {
    capturedAt: '2026-12-31T10:00:00.000Z', source: 'test', branch: 'main', requiredChecks: ['A', 'B'],
    upToDateBeforeMerge: true, appliesToAdmins: true, pullRequestReviewRequired: true,
  }
  expect(settingGaps(strict, ['A', 'B'])).toEqual([])
  expect(settingGaps({ ...strict, requiredChecks: ['A (renamed)'], appliesToAdmins: false }, ['A'])).toEqual([
    'not required: A', 'administrators can bypass the rules',
  ])
  expect(settingGaps({ ...strict, upToDateBeforeMerge: null }, ['A'])).toEqual(['not known whether a branch may merge when it is behind'])
})
