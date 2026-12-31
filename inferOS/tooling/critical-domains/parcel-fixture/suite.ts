import { defineSuite } from '../suite.ts'
import { parcelTests } from './acceptance.ts'
import { parcelsContract } from './contract.ts'
import { regressions } from './regressions.ts'
import { runSteps, search } from './steps.ts'
import { implementations, knownBad } from './subjects.ts'

export const parcels = defineSuite({
  implementations, knownBad, contract: parcelsContract, acceptance: parcelTests, regressions, runSteps, search,
})
