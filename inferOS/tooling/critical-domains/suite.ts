import { checkRequirements, type AcceptanceTests, type Requirement, type Result } from '../acceptance/check.ts'
import { runContract, type CaseResult, type ContractCase } from '../deep-interfaces/run-contract.ts'
import type { Counterexample } from '../test-the-tests/search.ts'

/** What a domain supplies. `Session` is one fresh implementation under test. */
export interface SuiteParts<Session extends { close(): void }, Step> {
  /** By the names in the registry. A pure domain has one, called `domain`. */
  implementations: Record<string, () => Session>
  /** Broken on purpose, each with the contract cases that must catch it. */
  knownBad: Record<string, { open: () => Session; caughtBy: readonly string[] }>
  contract: readonly ContractCase<Session>[]
  acceptance: AcceptanceTests<Session>
  regressions: readonly { foundOn: string; seed: number; steps: Step[] }[]
  runSteps(open: () => Session, steps: readonly Step[]): Promise<void>
  search(open: () => Session, seed?: number): Promise<Counterexample<Step> | undefined>
}

/** The same for every domain, so that one runner serves them all. */
export interface DomainSuite {
  implementations: readonly string[]
  knownBad: readonly { name: string; caughtBy: readonly string[] }[]
  contractCases: readonly string[]
  acceptanceIds: readonly string[]
  regressions: readonly { foundOn: string; seed: number; steps: readonly unknown[] }[]
  /** Each takes the name of an implementation, real or broken, and throws if there is no such name. */
  runContract(name: string): Promise<CaseResult[]>
  runAcceptance(name: string, requirements: readonly Requirement[]): Promise<Result[]>
  replay(name: string): Promise<CaseResult[]>
  search(name: string, seed?: number): Promise<Counterexample<unknown> | undefined>
}

export function defineSuite<Session extends { close(): void }, Step>(parts: SuiteParts<Session, Step>): DomainSuite {
  const { implementations, knownBad, contract, acceptance, regressions, runSteps, search } = parts
  // A map, because `implementations['toString']` would find an inherited function.
  const subjects = new Map([
    ...Object.entries(implementations),
    ...Object.entries(knownBad).map(([name, { open }]) => [name, open] as const),
  ])
  const find = (name: string) => {
    const open = subjects.get(name)
    if (open === undefined) throw new Error(`choose one of: ${[...subjects.keys()].join(', ')}`)
    return open
  }
  return {
    implementations: Object.keys(implementations),
    knownBad: Object.entries(knownBad).map(([name, { caughtBy }]) => ({ name, caughtBy })),
    contractCases: contract.map(({ name }) => name),
    acceptanceIds: Object.keys(acceptance),
    regressions,
    runContract: async (name) => runContract(contract, find(name)),
    runAcceptance: async (name, requirements) => checkRequirements(requirements, acceptance, find(name)),
    async replay(name) {
      const open = find(name)
      if (regressions.length === 0) throw new Error('no regressions are saved')
      const results: CaseResult[] = []
      for (const { foundOn, steps } of regressions) {
        const failure = await runSteps(open, steps).then(() => undefined, (error: unknown) => String(error))
        results.push({ name: `the case found on ${foundOn}`, ...(failure !== undefined && { failure }) })
      }
      return results
    },
    search: async (name, seed) => search(find(name), seed),
  }
}
