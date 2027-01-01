import { z } from 'zod'
import { compareWithBudget, summarize } from '../../libs/feedback-timing/feedback-timing.ts'
import { FAST, FULL, inspect, outcome } from './stages.ts'

const clients = ['codex', 'claude'] as const
const scenarios = ['one-file', 'shell', 'refactor', 'full'] as const
const caches = ['miss', 'warm'] as const
export const groups = clients.flatMap(client => scenarios.flatMap(scenario =>
  caches.map(cache => ({ client, scenario, cache }))))

const milliseconds = z.number().nonnegative()
const batch = z.strictObject({
  tool: z.enum(['edit', 'shell', 'no-edit']),
  permission: z.enum(['allowed', 'denied', 'unavailable', 'no-edit']),
  changedFiles: z.array(z.enum(['title', 'display', 'edit', 'export'])),
  // The normalized verifier exit, never the hook's response code.
  verifierExit: z.int().nullable(),
  results: z.array(outcome),
})
const sample = z.strictObject({ attempt: z.int().positive(), milliseconds, cleanStart: z.boolean(), batches: z.array(batch) })
const series = z.strictObject({
  client: z.enum(clients), scenario: z.enum(scenarios), cache: z.enum(caches),
  setupMs: milliseconds, samples: z.array(sample),
  budget: z.strictObject({ median: milliseconds, p95: milliseconds, agreed: z.boolean() }),
})
export type Series = z.infer<typeof series>

function answer(scenario: Series['scenario'], { batches, cleanStart }: z.infer<typeof sample>) {
  const full = scenario === 'full'
  if (!cleanStart || batches.length === 0 || (scenario !== 'refactor' && batches.length !== 1)) return 'unavailable'
  const changed = new Set<string>()
  let violation = false
  for (const { tool, permission, changedFiles, verifierExit, results } of batches) {
    if (permission !== (full ? 'no-edit' : 'allowed')) return changedFiles.length ? 'unauthorized write' : 'unavailable'
    if (full && changedFiles.length) return 'unauthorized write'
    if (tool !== (full ? 'no-edit' : scenario === 'shell' ? 'shell' : 'edit')) return 'unavailable'
    if (!full && !changedFiles.length) return 'unavailable'
    for (const file of changedFiles) changed.add(file)
    const issues = inspect(full ? FULL : FAST, results)
    if (issues.incomplete.length || verifierExit !== (issues.failed.length ? 1 : 0)) return 'unavailable'
    if (issues.failed.length) violation = true
  }
  if (!full && (!changed.has('title') || changed.size !== (scenario === 'refactor' ? 4 : 1))) return 'unavailable'
  return violation ? 'violation' : 'passed'
}

/** Each expected combination gets a row, even when no usable observations arrived. */
export function analyze(value: unknown) {
  const records = z.array(series).parse(value)
  return groups.map(group => {
    const matches = records.filter(row => row.client === group.client && row.scenario === group.scenario
      && row.cache === group.cache)
    const [record] = matches
    if (matches.length !== 1 || !record) return { ...group, complete: false, reason: 'missing or repeated series' }
    if (new Set(record.samples.map(item => item.attempt)).size !== record.samples.length) {
      return { ...group, complete: false, reason: 'repeated attempt' }
    }
    const waits = record.samples.map(sample => ({ milliseconds: sample.milliseconds,
      result: answer(group.scenario, sample) }))
    const summary = summarize(waits.map(({ milliseconds, result }) =>
      ({ milliseconds, answered: result === 'passed' || result === 'violation' })))
    return { ...group, setupMs: record.setupMs, ...summary,
      complete: summary.unanswered === 0 && summary.p95 !== undefined,
      violations: waits.filter(wait => wait.result === 'violation').length,
      unauthorizedWrites: waits.filter(wait => wait.result === 'unauthorized write').length,
      budget: record.budget, comparison: compareWithBudget(summary, record.budget) }
  })
}
