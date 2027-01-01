import { expect, it } from 'vitest'
import { systemMeter } from '../../infra/performance/meter.ts'
import { judge, runRecord, type RunRecord } from '../../libs/performance-budget/index.ts'
import type { CandidateName } from './candidates.ts'
import { budget, runDrafts } from './measure.ts'
import { measureDrafts, PROFILES } from './workload.ts'

const origin = { trigger: 'test', command: 'pnpm test:run' }

const simulated = new Map<CandidateName, Promise<RunRecord>>()
/** The same code gives the same made-up times, so each version runs once. */
function simulate(candidate: CandidateName): Promise<RunRecord> {
  const run = simulated.get(candidate) ?? runDrafts({ profile: 'simulated', candidate, ...origin }).then((result) => result.run)
  simulated.set(candidate, run)
  return run
}

// The short check for pull requests. Real stores, real files, and no timing is judged.
it('keeps the real draft paths within their count budgets', { timeout: 30_000 }, async () => {
  const { run, traces } = await runDrafts({ profile: 'counts', ...origin })
  const { verdict, rows, broken } = judge({ budget, candidate: run, baseline: undefined, scope: 'counts' })
  expect(rows.filter(({ gate, status }) => gate === 'blocking' && status !== 'within')).toEqual([])
  expect({ verdict, broken }).toEqual({ verdict: 'passed', broken: [] })
  expect(runRecord.parse(JSON.parse(JSON.stringify(run)))).toEqual(run)
  expect(run.conditions.isolated).toBe(false)
  expect(run.owner).toBe('Factory Level maintainer')
  expect(runRecord.safeParse({ ...run, operations: [...run.operations, ...run.operations] }).success).toBe(false)
  const partial = structuredClone(run)
  const sqlite = partial.operations.find(({ operation }) => operation === 'sqlite/save')
  sqlite?.metrics['queries']?.pop()
  expect(judge({ budget, candidate: partial, baseline: undefined, scope: 'counts' }).verdict).toBe('inconclusive')

  // Check instrumentation against the last trace without enforcing unapproved limits.
  expect(traces).toHaveLength(10)
  for (const { operation, events } of traces) {
    const metrics = run.operations.find((each) => each.operation === operation)?.metrics
    const counters = events.findLast(({ event }) => event === 'operation.outcome')?.counters
    if (!counters) throw new Error(`no counters for ${operation}`)
    expect(metrics?.['storageReads']?.at(-1)?.at(-1)).toBe(counters.reads)
    expect(metrics?.['storageWrites']?.at(-1)?.at(-1)).toBe(counters.writes)
    expect(metrics?.['queries']?.at(-1)?.at(-1)).toBe(counters.queries ?? undefined)
  }
})

it('keeps reviewed blocking rules separate from unapproved count and timing proposals', () => {
  expect(budget.rules.filter((rule) => rule.gate === 'blocking').map(({ metric, limit }) => [metric, limit])).toEqual([
    ['storageWrites', 0], ['queries', 4], ['errorRate', 0],
  ])
  expect(budget.rules.find((rule) => rule.gate === 'blocking' && rule.metric === 'storageWrites')?.operations).toEqual([
    'memory/retry', 'memory/conflict', 'memory/revoked', 'sqlite/retry', 'sqlite/conflict', 'sqlite/revoked',
  ])
  expect(budget.rules.filter((rule) => rule.gate === 'advisory').map(({ metric, statistic, limit }) => [metric, statistic, limit])).toEqual([
    ['endToEndMs', 'median', 50], ['endToEndMs', 'p95', 100], ['endToEndMs', 'p99', 250], ['peakMemoryMiB', 'max', 512],
  ])
})

it('detects a planted read by count and a slowdown by time, and passes the corrected run', { timeout: 60_000 }, async () => {
  const baseline = await simulate('current')
  const over = async (name: CandidateName) => {
    const { verdict, rows } = judge({ budget, candidate: await simulate(name), baseline, scope: 'all' })
    return { verdict, metrics: new Set(rows.filter(({ status }) => status === 'over').map(({ metric }) => metric)) }
  }
  const extraRead = await over('extra-read')
  expect((await simulate('extra-read')).operations.flatMap((entry) => entry.broken)).toEqual([])
  expect(extraRead.verdict).toBe('failed')
  expect(extraRead.metrics).toContain('storageReads')
  expect(extraRead.metrics).toContain('queries')
  const slow = await over('slow-service')
  const latency = judge({ budget, candidate: await simulate('slow-service'), baseline, scope: 'all' }).rows
  expect(latency.find((row) => row.metric === 'endToEndMs' && row.statistic === 'median')).toMatchObject({
    gate: 'advisory', status: 'over',
  })
  expect(slow.verdict).toBe('passed')
  expect(slow.metrics).toEqual(new Set(['endToEndMs', 'handlerMs', 'callsPerSecond', 'cpuMsPerCall']))
  expect(await over('current')).toEqual({ verdict: 'passed', metrics: new Set() })
})

it.each([
  ['skips-permission', 'revoked', 'expected "not allowed", received "saved"'],
  ['writes-twice', 'save', 'stored 2 new revisions, not 1'],
  ['hides-conflict', 'conflict', 'expected "operation_conflict", received "saved"'],
] as const)('fails %s, whatever its speed', { timeout: 30_000 }, async (name, operation, promise) => {
  const { run: candidate } = await runDrafts({ profile: 'counts', candidate: name, ...origin })
  expect(candidate.operations.find((each) => each.operation === `sqlite/${operation}`)?.broken).toContain(promise)
  expect(judge({ budget, candidate, baseline: undefined, scope: 'counts' }).verdict).toBe('failed')
})

it('says so when the time ceiling stops it', async () => {
  const { reason } = await measureDrafts({ settings: { ...PROFILES.counts, maxMs: 0 }, meter: systemMeter(), candidate: 'current' })
  expect(reason).toBe('stopped at the 0 ms ceiling')
})

it('refuses the long timing run unless someone says the machine is isolated', async () => {
  await expect(runDrafts({ profile: 'timings', ...origin })).rejects.toThrow('isolated machine')
})
