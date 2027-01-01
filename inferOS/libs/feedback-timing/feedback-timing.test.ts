import { array, assert, nat, property } from 'fast-check'
import { describe, expect, it } from 'vitest'
import { compareStageTimes, compareWithBudget, type Sample, summarize } from './feedback-timing.ts'

const answered = (...times: number[]): Sample[] => times.map((milliseconds) => ({ milliseconds, answered: true }))
const upTo = (count: number) => Array.from({ length: count }, (_each, index) => index + 1)

describe('summarize', () => {
  it.each([
    [[30, 10, 20], 20],
    [[40, 10, 30, 20], 25],
    [[7], 7],
  ])('T1: the median of %j is %d', (times, median) => {
    expect(summarize(answered(...times)).median).toBe(median)
  })

  it('T1: keeps a finite median for large observations', () => {
    expect(summarize(answered(Number.MAX_VALUE, Number.MAX_VALUE)).median).toBe(Number.MAX_VALUE)
  })

  it('T2: gives a 95th percentile from 20 samples on', () => {
    expect(summarize(answered(...upTo(19))).p95).toBeUndefined()
    expect(summarize(answered(...upTo(20))).p95).toBe(19)
    expect(summarize(answered(...upTo(100).toReversed())).p95).toBe(95)
  })

  it('T2: the 95th percentile was measured, and at most 5% took longer', () => {
    assert(property(array(nat(100_000), { minLength: 20, maxLength: 200 }), (times) => {
      const p95 = summarize(answered(...times)).p95 ?? Number.NaN
      expect(times).toContain(p95)
      expect(times.filter((time) => time > p95).length).toBeLessThanOrEqual(times.length * 0.05)
    }))
  })

  it('T3: counts a run without an answer apart', () => {
    expect(summarize([...answered(100, 200), { milliseconds: 1, answered: false }]))
      .toEqual({ samples: 2, unanswered: 1, median: 150, p95: undefined })
    expect(summarize([{ milliseconds: 1, answered: false }]))
      .toEqual({ samples: 0, unanswered: 1, median: undefined, p95: undefined })
  })

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('rejects a time of %d', (milliseconds) => {
    expect(() => summarize(answered(milliseconds))).toThrow(RangeError)
  })
})

describe('compareWithBudget', () => {
  const budget = { median: 15, p95: 19, agreed: true }

  it('T4: needs both times to be within', () => {
    const summary = summarize(answered(...upTo(20)))
    expect(compareWithBudget(summary, budget)).toBe('within')
    expect(compareWithBudget(summary, { ...budget, median: 10 })).toBe('over')
    expect(compareWithBudget(summary, { ...budget, p95: 18 })).toBe('over')
  })

  it('T4: even twenty answers cannot hide an outage', () => {
    const summary = summarize([...answered(...upTo(20)), { milliseconds: 1, answered: false }])
    expect(compareWithBudget(summary, budget)).toBe('incomplete')
    expect(() => compareWithBudget(summary, { ...budget, p95: Number.POSITIVE_INFINITY })).toThrow(RangeError)
  })

  it('T4: has no verdict without an agreed budget or enough samples', () => {
    expect(compareWithBudget(summarize(answered(...upTo(20))), { ...budget, agreed: false })).toBe('not agreed')
    expect(compareWithBudget(summarize(answered(...upTo(19))), budget)).toBe('too few samples')
    expect(compareWithBudget(summarize([]), budget)).toBe('too few samples')
  })
})

describe('compareStageTimes', () => {
  const limits = { factor: 1.5, milliseconds: 1000 }
  const before = new Map([['types', 2000], ['imports', 100], ['lint', 10_000]])

  it('T5: refuses invalid observations and thresholds', () => {
    const invalid = new Map([['tests', Number.NaN]])
    expect(() => compareStageTimes(invalid, before, limits)).toThrow(RangeError)
    expect(() => compareStageTimes(before, invalid, limits)).toThrow(RangeError)
    expect(() => compareStageTimes(before, before, { ...limits, factor: 0.5 })).toThrow(RangeError)
    expect(() => compareStageTimes(before, before, { ...limits, milliseconds: -1 })).toThrow(RangeError)
  })

  it('T5: names only the stage that really got slower', () => {
    const after = new Map([['types', 7000], ['imports', 900], ['lint', 12_000]])
    expect(compareStageTimes(before, after, limits)).toEqual({ slower: [{ stage: 'types', before: 2000, after: 7000 }], missing: [] })
  })

  it('T5: the limits themselves are not slower', () => {
    expect(compareStageTimes(new Map([['a', 2000]]), new Map([['a', 3000]]), limits).slower).toEqual([])
    expect(compareStageTimes(new Map([['a', 2000]]), new Map([['a', 3001]]), limits).slower).toHaveLength(1)
  })

  it('T5: names a stage that did not run', () => {
    expect(compareStageTimes(before, new Map([['types', 1]]), limits)).toEqual({ slower: [], missing: ['imports', 'lint'] })
  })
})
