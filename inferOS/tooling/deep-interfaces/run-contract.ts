export interface ContractCase<Session> {
  name: string
  run(session: Session): Promise<void>
}

export interface CaseResult {
  name: string
  /** Absent when the case passed. */
  failure?: string
}

/** Runs every case, each against its own fresh session. Throws if there is none, as that proves nothing. */
export async function runContract<Session extends { close(): void }>(
  cases: readonly ContractCase<Session>[], open: () => Session,
): Promise<CaseResult[]> {
  if (cases.length === 0) throw new Error('the contract has no cases')
  const results: CaseResult[] = []
  for (const { name, run } of cases) {
    const session = open()
    try {
      await run(session)
      results.push({ name })
    } catch (error) {
      results.push({ name, failure: error instanceof Error ? error.message : String(error) })
    } finally {
      session.close()
    }
  }
  return results
}
