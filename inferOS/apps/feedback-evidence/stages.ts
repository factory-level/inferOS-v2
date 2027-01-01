import { z } from 'zod'

/** Independent expectations. A test compares both sets to the verifier's public list. */
export const FAST = ['types', 'strict-types', 'entry-points', 'domain-coverage', 'duplicates', 'imports'] as const
export const FULL = [...FAST, 'lint', 'tests', 'contract-memory', 'contract-sqlite', 'domain-contracts',
  'invariants', 'generated', 'regressions', 'mutation', 'acceptance', 'instructions', 'client-files',
  'agent-policy', 'dependencies', 'sources', 'secrets'] as const
export const OFFLINE = [...FULL.filter(id => id !== 'dependencies'), 'build'] as const

export const outcome = z.strictObject({
  id: z.enum([...FULL, 'build']),
  status: z.enum(['passed', 'failed', 'incomplete']),
  exitCode: z.int().nullable(),
})
export type Outcome = z.infer<typeof outcome>

/** A crash may also exit 1. Only a confirmed violation counts as a code failure. */
export function inspect(required: readonly string[], results: readonly Outcome[]) {
  const failed: string[] = []
  const incomplete: string[] = []
  const missing = new Set(required)
  for (const { id, status, exitCode } of results) {
    if (!missing.delete(id)) incomplete.push(id + ' unexpected or repeated')
    if (status === 'failed' && exitCode === 1) failed.push(id)
    else if (status !== 'passed' || exitCode !== 0) incomplete.push(id + ' unavailable or inconsistent')
  }
  for (const id of missing) incomplete.push(id + ' missing')
  return { failed, incomplete }
}
