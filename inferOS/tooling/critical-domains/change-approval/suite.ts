import { defineSuite } from '../suite.ts'
import { approvalTests } from './acceptance.ts'
import { approvalContract } from './contract.ts'
import { regressions } from './regressions.ts'
import { runSteps, search } from './steps.ts'
import { implementations, knownBad } from './subjects.ts'

export const approval = defineSuite({
  implementations, knownBad, contract: approvalContract, acceptance: approvalTests, regressions, runSteps, search,
})
