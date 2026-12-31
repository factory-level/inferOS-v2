import { readFileSync } from 'node:fs'
import { z } from 'zod'

const catalog = z.strictObject({
  requirements: z.array(z.strictObject({
    id: z.string().regex(/^[A-Z]+-\d{3}$/),
    statement: z.string().min(1),
    example: z.string().min(1),
  })).min(1),
})

export type Requirement = z.infer<typeof catalog>['requirements'][number]

/** One test per requirement ID. A test throws when its requirement is violated. */
export type AcceptanceTests<Session> = Record<string, (session: Session) => Promise<void>>

export interface Result {
  id: string
  statement: string
  /** Why the requirement counts as violated. Absent when its test passed. */
  failure?: string
}

export function readRequirements(path: string): Requirement[] {
  const json: unknown = JSON.parse(readFileSync(path, 'utf8'))
  const { requirements } = catalog.parse(json)
  const ids = requirements.map(({ id }) => id)
  const repeated = ids.find((id, index) => ids.indexOf(id) !== index)
  if (repeated !== undefined) throw new Error(`${repeated} is listed twice in ${path}`)
  return requirements
}

/**
 * Tests every requirement against its own fresh session. A requirement without a test, or a test
 * without a requirement, is a failure. If `open` throws there is no verdict, so that is passed on.
 */
export async function checkRequirements<Session extends { close(): void }>(
  requirements: readonly Requirement[],
  tests: AcceptanceTests<Session>,
  open: () => Session,
): Promise<Result[]> {
  const results: Result[] = []
  for (const { id, statement } of requirements) {
    const test = tests[id]
    if (test === undefined) {
      results.push({ id, statement, failure: 'it has no acceptance test' })
      continue
    }
    const session = open()
    try {
      await test(session)
      results.push({ id, statement })
    } catch (error) {
      results.push({ id, statement, failure: error instanceof Error ? error.message : String(error) })
    } finally {
      session.close()
    }
  }
  const known = new Set(requirements.map(({ id }) => id))
  for (const id of Object.keys(tests)) {
    if (!known.has(id)) results.push({ id, statement: '(unknown)', failure: 'it has a test but is not a listed requirement' })
  }
  return results
}
