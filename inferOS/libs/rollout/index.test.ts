import { describe, expect, it } from 'vitest'
import { findHaltReasons, p95, pathFor, readFlag, rolloutPlan, type PathMetrics } from './index.ts'

const NAME = 'drafts.test'
const people = Array.from({ length: 1000 }, (_, index) => `fake-${index}`)

describe('a flag', () => {
  it('reads a canary', () => {
    expect(readFlag({ [NAME]: { state: 'canary', percent: 50 } }, NAME)).toEqual({ state: 'canary', percent: 50 })
  })

  it.each<[string, unknown]>([
    ['there are no flags', undefined], ['the flags are not an object', 'canary'], ['it is missing', {}],
    ['another one is on', { other: { state: 'canary', percent: 10 } }], ['it is only truthy', { [NAME]: true }],
    ['its state is unknown', { [NAME]: { state: 'on', percent: 10 } }], ['it has no percentage', { [NAME]: { state: 'canary' } }],
    ['it covers everybody', { [NAME]: { state: 'canary', percent: 100 } }], ['it covers 51 percent', { [NAME]: { state: 'canary', percent: 51 } }],
    ['it covers nobody', { [NAME]: { state: 'canary', percent: 0 } }], ['it covers half a percent', { [NAME]: { state: 'canary', percent: 0.5 } }],
    ['it has an extra field', { [NAME]: { state: 'canary', percent: 10, skipPermission: true } }],
  ])('is off when %s', (_case, flags) => {
    expect(readFlag(flags, NAME)).toEqual({ state: 'off' })
  })

  it('does not find inherited names', () => {
    expect(readFlag(Object.create({ [NAME]: { state: 'canary', percent: 10 } }), NAME)).toEqual({ state: 'off' })
  })

  it('sends nobody to the candidate when off', () => {
    expect(people.filter((person) => pathFor({ state: 'off' }, NAME, person) === 'candidate')).toEqual([])
  })

  it('keeps everybody where they were as it grows, and covers about the share it says', () => {
    const cohort = (percent: number) => people.filter((person) => pathFor({ state: 'canary', percent }, NAME, person) === 'candidate')
    expect(cohort(20)).toEqual(cohort(20))
    expect(cohort(50)).toEqual(expect.arrayContaining(cohort(20)))
    expect(cohort(20).length).toBeGreaterThan(150)
    expect(cohort(20).length).toBeLessThan(250)
  })
})

const plan = rolloutPlan.parse({
  schema: 'rollout-plan/v1', flag: NAME, percent: 20, windowMs: 1000, minimumRequests: 20,
  guards: { errorRateIncrease: 0.05, p95LatencyRatio: 1.5 },
})
const allAt = (ms: number, count = 20) => ({ latenciesMs: Array.from({ length: count }, () => ms) })
const metrics = (change: Partial<PathMetrics> = {}): PathMetrics =>
  ({ requests: 20, traced: 20, errors: 0, breaches: 0, ...allAt(4), ...change })
const judge = (candidate: Partial<PathMetrics>, current: Partial<PathMetrics> = {}, elapsed = 1000) =>
  findHaltReasons(plan, elapsed, { current: metrics(current), candidate: metrics(candidate) })

it('has nothing against a healthy run, up to exactly the limits', () => {
  expect(judge({})).toEqual([])
  expect(judge({ errors: 1, ...allAt(6) })).toEqual([])
})

it.each<[string, Partial<PathMetrics>, string]>([
  ['one broken invariant', { breaches: 1 }, 'invariant_breach'],
  ['one missing trace', { traced: 19 }, 'missing_telemetry'],
  ['one missing latency', allAt(4, 19), 'missing_telemetry'],
  ['one error too many', { errors: 2 }, 'error_regression'],
  ['too much latency', allAt(6.1), 'latency_regression'],
])('halts on %s', (_case, change, reason) => {
  expect(judge(change)).toEqual([reason])
})

it('halts when the current path is what broke or went unseen, because there is nothing to compare with', () => {
  expect(judge({}, { breaches: 1 })).toEqual(['invariant_breach'])
  expect(judge({}, { traced: 0, latenciesMs: [] })).toEqual(['missing_telemetry', 'latency_regression'])
})

it('wants the whole window and enough requests on both paths', () => {
  expect(judge({}, {}, 999)).toEqual(['insufficient_evidence'])
  expect(judge({}, {}, Number.NaN)).toEqual(['insufficient_evidence'])
  const few = { requests: 19, traced: 19, errors: 19, ...allAt(99, 19) }
  expect(judge(few)).toEqual(['insufficient_evidence'])
  expect(judge({}, few)).toEqual(['insufficient_evidence'])
  expect(judge({ ...few, breaches: 1 })).toEqual(['invariant_breach', 'insufficient_evidence'])
})

it('takes the 95th percentile by rank', () => {
  expect(p95(Array.from({ length: 100 }, (_, index) => 100 - index))).toBe(95)
  expect(p95([])).toBeNaN()
})
