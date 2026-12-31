import * as fc from 'fast-check'
import { PROPERTY_RUN_OPTIONS } from '@gadgets/scripts/property-runs'
import type { ContractSession } from '../deep-interfaces/contract.ts'
import { matchesModel, type Step } from './steps.ts'

/** Shared by every run of the property. The seed is fixed unless FAST_CHECK_SEED sets another. */
export const RUN_OPTIONS = { seed: 1, ...PROPERTY_RUN_OPTIONS, numRuns: 300 }

export interface Counterexample<Step> {
  seed: number
  /** The smallest failing steps fast-check could find. */
  steps: Step[]
  problem: string
}

/** Looks for steps on which a drafts implementation breaks the contract. */
export const search = (open: () => ContractSession, seed?: number): Promise<Counterexample<Step> | undefined> =>
  findCounterexample(matchesModel(open), seed)

/** Looks for steps that break a property. Throws if it cannot finish. */
export async function findCounterexample<Step>(
  property: fc.IAsyncProperty<[Step[]]>, seed = RUN_OPTIONS.seed,
): Promise<Counterexample<Step> | undefined> {
  const { failed, counterexample, errorInstance } = await fc.check(property, { ...RUN_OPTIONS, seed })
  if (!failed) return undefined
  if (counterexample === null) throw new Error('the search was cut short before it finished')
  const [steps] = counterexample
  return { seed, steps, problem: errorInstance instanceof Error ? errorInstance.message : String(errorInstance) }
}
