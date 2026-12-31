import { draftsContract, type ContractSession } from '../../domains/drafts/contract.ts'

export interface CaseResult {
  name: string
  /** Absent when the case passed. */
  failure?: string
}

/** Runs every contract case, each against its own fresh session. */
export async function runContract(open: () => ContractSession): Promise<CaseResult[]> {
  const results: CaseResult[] = []
  for (const { name, run } of draftsContract) {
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
