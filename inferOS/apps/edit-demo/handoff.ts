import { z } from 'zod'

const status = z.enum(['passed', 'failed', 'incomplete'])

/** The part of the verifier's `--report` file that we use. */
export const reportSchema = z.object({
  set: z.enum(['fast', 'full']),
  status,
  base: z.string(),
  milliseconds: z.number(),
  stages: z.array(z.object({
    id: z.string(), rule: z.string(), status, exitCode: z.int().nullable(),
    milliseconds: z.number(), findings: z.array(z.string()),
  })),
})
export type Report = z.infer<typeof reportSchema>

const EXPECTED = new Map([
  ['types', 'The inferOS project compiles without type errors.'],
  ['strict-types', 'No type escapes and no unvalidated data.'],
  ['entry-points', 'A domain is imported only through its public entry point.'],
  ['domain-coverage', 'Every domain is classified and registered.'],
  ['duplicates', 'No function repeats one that already exists.'],
  ['imports', 'Imports point inward: apps, infra, domains, libs.'],
])

/** A place as the stages print it. Absolute paths and paths that leave the repository are refused. */
const PLACE = /^(?!\/|~)(?!.*\.\.\/)([\w@.-]+(?:\/[\w@.-]+)+:\d+)\b/

/** What an agent needs to act on each stage that did not pass. The verifier's status is kept as it is. */
export function handoffs({ base, stages }: Report) {
  return stages.filter((stage) => stage.status !== 'passed').map((stage) => ({
    stage: stage.id,
    rule: stage.rule,
    verdict: stage.status,
    exitCode: stage.exitCode,
    location: stage.status === 'failed'
      ? stage.findings.map((line) => PLACE.exec(line.trim())?.[1]).find((place) => place !== undefined) ?? null
      : null,
    expected: EXPECTED.get(stage.id) ?? 'The check exits with 0.',
    observed: stage.findings,
    // Only a confirmed violation is the code's fault. A check without a verdict uses up no attempt.
    countsAsAttempt: stage.status === 'failed',
    next: stage.status === 'failed' ? 'Fix the code, then check again.' : 'Repair the tool. Do not change the code for this.',
    reproduce: `node inferOS/tooling/verify/cli.ts stage ${stage.id} --base ${base}`,
  }))
}
