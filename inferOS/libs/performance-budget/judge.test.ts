import { describe, expect, it } from 'vitest'
import { judge } from './judge.ts'
import type { Budget, Rule, RunRecord } from './record.ts'

const MACHINE = 'sqlite/save endToEndMs p95'
const COUNT = 'sqlite/save queries max'

const latencyRule: Rule = {
  operations: ['sqlite/save'], metric: 'endToEndMs', statistic: 'p95', unit: 'ms', depends: 'machine', better: 'lower', limit: 100, allowedChange: { by: 'percent', value: 20 }, gate: 'advisory',
}
const budget: Budget = {
  schema: 'performance-budget/v1', version: 1, owner: 'maintainer', workload: { name: 'example', version: 1 },
  noise: { requireIsolated: true, maxLoadPerCpu: 0.25, maxSpread: 0.1 },
  minimumSamples: { max: 1, median: 20, p95: 200, p99: 1000 },
  rules: [
    { operations: ['sqlite/save'], metric: 'queries', statistic: 'max', unit: '', depends: 'code', better: 'lower', limit: 4, allowedChange: { by: 'amount', value: 0 }, gate: 'blocking' },
    latencyRule,
  ],
}

const times = (value: number, count = 100) => [0, 1].map(() => Array.from({ length: count }, () => value))

function run({ queries = 4, latency = times(10), broken = [], ...changes }: Partial<RunRecord> & { queries?: number; latency?: number[][]; broken?: string[] } = {}): RunRecord {
  return {
    schema: 'performance-run/v1', evidence: 'measured', reason: null,
    revision: { commit: 'a'.repeat(40), clean: true }, owner: 'maintainer', trigger: 'test', command: 'test',
    startedAt: '2026-12-31T00:00:00.000Z', elapsedMs: 1,
    workload: { name: 'example', version: 1, settings: { samples: 100 } }, machine: { cpu: 'one' },
    conditions: { isolated: true, loadPerCpuBefore: 0, loadPerCpuAfter: 0 },
    operations: [{ operation: 'sqlite/save', attempts: 200, broken, metrics: { queries: [[queries]], endToEndMs: latency } }],
    ...changes,
  }
}

const judged = (candidate: RunRecord, baseline: RunRecord | undefined = run()) => {
  const { verdict, rows } = judge({ budget, candidate, baseline, scope: 'all' })
  const row = (name: string) => rows.find(({ operation, metric, statistic }) => `${operation} ${metric} ${statistic}` === name)
  return { verdict, count: row(COUNT), time: row(MACHINE) }
}

describe('a comparison', () => {
  it('passes an equal run and shows both values and the difference', () => {
    const { verdict, count, time } = judged(run({ latency: times(11) }))
    expect(verdict).toBe('passed')
    expect(count).toMatchObject({ baseline: 4, candidate: 4, difference: 0, status: 'within' })
    expect(time).toMatchObject({ baseline: 10, candidate: 11, difference: 1, status: 'within' })
  })

  it('fails on one more query, even below the absolute limit', () => {
    expect(judged(run({ queries: 5 }))).toMatchObject({ verdict: 'failed', count: { status: 'over' } })
    expect(judged(run({ queries: 4 }), run({ queries: 3 }))).toMatchObject({ verdict: 'failed', count: { status: 'over' } })
  })

  it('reports a slowdown without blocking while timings are advisory', () => {
    expect(judged(run({ latency: times(12) })).time).toMatchObject({ status: 'within' })
    expect(judged(run({ latency: times(12.1) }))).toMatchObject({ verdict: 'passed', time: { status: 'over', gate: 'advisory' } })
    expect(judged(run({ latency: times(101) }), run({ latency: times(100) })).time).toMatchObject({ status: 'over' })
  })

  it('does not turn a proposed relative limit into an absolute failure', () => {
    const rules = budget.rules.map((rule) => ({ ...rule, allowedChange: { ...rule.allowedChange, proposed: true } }))
    const check = (queries: number) => judge({ budget: { ...budget, rules }, candidate: run({ queries }), baseline: run({ queries: 3 }), scope: 'all' })
    expect(check(4).verdict).toBe('passed')
    expect(check(4).rows[0]).toMatchObject({ status: 'over', gate: 'proposed' })
    expect(check(5).verdict).toBe('failed')
  })

  it('reads a floor for metrics where more is better', () => {
    const rule: Rule = { ...latencyRule, better: 'higher', limit: 5 }
    const at = (value: number) => judge({ budget: { ...budget, rules: [rule] }, candidate: run({ latency: times(value) }), baseline: run(), scope: 'all' }).rows[0]?.status
    expect([at(20), at(8), at(7.9), at(4)]).toEqual(['within', 'within', 'over', 'over'])
  })

  it('fails on a broken guarantee however fast the run was', () => {
    expect(judged(run({ broken: ['saved twice'], latency: times(1) })).verdict).toBe('failed')
    expect(judged(run({ broken: ['saved twice'], reason: 'stopped' })).verdict).toBe('failed')
  })
})

describe('an inconclusive result', () => {
  it.each<[string, RunRecord, RunRecord | undefined, string]>([
    ['another machine', run({ machine: { cpu: 'two' } }), run(), 'another machine: cpu'],
    ['too few samples', run({ latency: times(10, 99) }), run(), '198 samples, needs 200'],
    ['a shared host', run({ conditions: { isolated: false, loadPerCpuBefore: 0, loadPerCpuAfter: 0 } }), run(), 'not isolated'],
    ['a busy host', run({ conditions: { isolated: true, loadPerCpuBefore: 0, loadPerCpuAfter: 0.3 } }), run(), 'host was busy'],
    ['unsteady repetitions', run({ latency: [...times(10).slice(1), ...times(12).slice(1)] }), run(), 'repetitions differ'],
    ['a baseline of uncommitted code', run(), run({ revision: { commit: 'b'.repeat(40), clean: false } }), 'uncommitted'],
  ])('names %s, and still judges the counts', (_name, candidate, baseline, reason) => {
    const result = judged(candidate, baseline)
    expect(result).toMatchObject({ verdict: 'inconclusive', count: { status: 'within' }, time: { status: 'inconclusive' } })
    expect(result.time?.reason).toContain(reason)
  })

  it.each<[string, RunRecord, RunRecord, string]>([
    ['another workload', run({ workload: { name: 'example', version: 1, settings: { samples: 5 } } }), run(), 'another workload'],
    ['a run that stopped early', run({ reason: 'time ceiling' }), run(), 'time ceiling'],
    ['a simulated run beside a measured one', run({ evidence: 'simulated' }), run(), 'simulated'],
    ['a subject that was unavailable', run({ evidence: 'unavailable', reason: 'no model', operations: [] }), run(), 'no model'],
    ['an operation that did not run', run({ operations: [] }), run(), 'not measured'],
  ])('covers every row for %s', (_name, candidate, baseline, reason) => {
    const result = judged(candidate, baseline)
    expect(result).toMatchObject({ verdict: 'inconclusive', count: { status: 'inconclusive' }, time: { status: 'inconclusive' } })
    expect(result.count?.reason).toContain(reason)
  })

  it('needs a baseline, but never hides a count over its limit', () => {
    const without = (candidate: RunRecord) => judge({ budget, candidate, baseline: undefined, scope: 'all' })
    expect(without(run()).verdict).toBe('inconclusive')
    expect(without(run()).rows.map(({ reason }) => reason)).toEqual(['no baseline', 'no baseline'])
    expect(without(run({ queries: 5 })).verdict).toBe('failed')
  })

  it('does not certify a comparison against an incorrect baseline', () => {
    expect(judged(run(), run({ broken: ['stored twice'] })).verdict).toBe('inconclusive')
  })

  it('refuses a budget written for another workload', () => {
    expect(() => judge({ budget: { ...budget, workload: { name: 'example', version: 2 } }, candidate: run(), baseline: run(), scope: 'all' })).toThrow('budget is for example v2')
  })
})

it('judges only counts against their limits in the short check', () => {
  const short = (queries: number) => judge({ budget, candidate: run({ queries }), baseline: undefined, scope: 'counts' })
  expect(short(4)).toMatchObject({ verdict: 'passed', rows: [{ metric: 'queries', status: 'within', baseline: null }] })
  expect(short(5).verdict).toBe('failed')
})

it('does not treat equally missing draft machine or workload details as a controlled comparison', () => {
  const workload = { name: 'drafts', version: 1 }
  const profile = {
    samples: 100, repetitions: 2, warmUp: 1, storedDrafts: 20, bodyLength: 2000, concurrency: 1, maxMs: 1_000, sqlite: 'file',
  }
  const machine = {
    cpu: 'fixture', cpus: 2, memoryGiB: 8, node: '24', sqlite: '3', kernel: '1', platform: 'test', temporaryFileSystem: 'test',
  }
  const compare = (candidate: RunRecord) => judge({ candidate, baseline: candidate, budget: { ...budget, workload }, scope: 'all' })
  const record = run({ workload: { ...workload, settings: profile }, machine })
  const operation = record.operations[0]
  if (!operation) throw new Error('missing example')
  operation.metrics['queries'] = times(4)
  expect(compare(record).verdict).toBe('passed')
  for (const invalid of [{}, { ...machine, cpu: 'unknown' }, { ...machine, cpus: 0 }]) {
    expect(compare({ ...record, machine: invalid }).verdict).toBe('inconclusive')
  }
  expect(compare({ ...record, workload: { ...workload, settings: { samples: 100, repetitions: 2 } } }).verdict).toBe('inconclusive')
})

it('keeps a partial over-budget proposal inconclusive even when an overage is visible', () => {
  const workload = { name: 'drafts', version: 1 }
  const record = run({ workload: { ...workload, settings: { repetitions: 2, samples: 100 } }, queries: 5 })
  const rules = budget.rules.map((rule) => ({ ...rule, gate: 'proposed' as const }))
  expect(judge({ budget: { ...budget, workload, rules }, candidate: record, baseline: undefined, scope: 'counts' }).verdict)
    .toBe('inconclusive')
})
