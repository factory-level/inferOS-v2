/** The files a measurement reads and writes. Shared by every benchmark. See docs/performance.md. */
import { z } from 'zod'

const facts = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
const amount = z.number().min(0)

export type Facts = z.infer<typeof facts>

const operationRecord = z.strictObject({
  operation: z.string().min(1),
  /** Measured calls, without the warm-up. */
  attempts: z.int().min(0),
  /** Promises that were not kept while measuring, each listed once. Any entry fails the run. */
  broken: z.array(z.string()),
  /** One list of values per repetition. A metric nobody could read is left out, never 0. */
  metrics: z.record(z.string(), z.array(z.array(amount))),
})

export type OperationRecord = z.infer<typeof operationRecord>

export const runRecord = z.strictObject({
  schema: z.literal('performance-run/v1'),
  /** `simulated` used a made-up clock or model. Only `measured` says anything about a real machine. */
  evidence: z.enum(['measured', 'simulated', 'unavailable']),
  /** Why the run is incomplete or did not happen. Null for a complete run. */
  reason: z.string().min(1).nullable(),
  revision: z.strictObject({ commit: z.string().regex(/^[0-9a-f]{40}$/), clean: z.boolean() }),
  owner: z.string().min(1),
  trigger: z.string().min(1),
  command: z.string().min(1),
  startedAt: z.iso.datetime(),
  elapsedMs: amount,
  workload: z.strictObject({ name: z.string().min(1), version: z.int().min(1), settings: facts }),
  machine: facts,
  conditions: z.strictObject({
    /** Whoever started the run said that nothing else was using the machine. */
    isolated: z.boolean(),
    loadPerCpuBefore: amount,
    loadPerCpuAfter: amount,
  }),
  operations: z.array(operationRecord).refine((records) =>
    new Set(records.map(({ operation }) => operation)).size === records.length, 'each operation must appear exactly once'),
})

export type RunRecord = z.infer<typeof runRecord>

const rule = z.strictObject({
  operations: z.array(z.string().min(1)).min(1),
  metric: z.string().min(1),
  statistic: z.enum(['max', 'median', 'p95', 'p99']),
  unit: z.string(),
  /** A count depends on the code alone. Everything else also depends on the machine and its neighbours. */
  depends: z.enum(['code', 'machine']),
  better: z.enum(['lower', 'higher']),
  /** The worst value allowed, whatever the baseline was. */
  limit: amount,
  /** How much worse than the baseline a value may be. */
  allowedChange: z.strictObject({ by: z.enum(['amount', 'percent']), value: amount, proposed: z.boolean().optional() }),
  /** Only approved blocking limits can fail the run. Proposed limits still need a decision. */
  gate: z.enum(['blocking', 'advisory', 'proposed']),
})

export type Rule = z.infer<typeof rule>
export type Statistic = Rule['statistic']

export const budgetFile = z.strictObject({
  schema: z.literal('performance-budget/v1'),
  version: z.int().min(1),
  owner: z.string().min(1),
  workload: z.strictObject({ name: z.string().min(1), version: z.int().min(1) }),
  noise: z.strictObject({
    requireIsolated: z.boolean(),
    maxLoadPerCpu: amount,
    /** The range of the repetitions' own medians, as a share of the smallest. */
    maxSpread: amount,
  }),
  minimumSamples: z.strictObject({
    max: z.int().min(1), median: z.int().min(1), p95: z.int().min(1), p99: z.int().min(1),
  }),
  rules: z.array(rule).min(1),
})

export type Budget = z.infer<typeof budgetFile>
