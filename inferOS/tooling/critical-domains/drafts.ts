import { saveDraftTests } from '../acceptance/save-draft.ts'
import { draftsContract } from '../deep-interfaces/contract.ts'
import { implementations, knownBad } from '../deep-interfaces/subjects.ts'
import { regressions } from '../test-the-tests/regressions.ts'
import { search } from '../test-the-tests/search.ts'
import { runSteps } from '../test-the-tests/steps.ts'
import { defineSuite } from './suite.ts'

export const drafts = defineSuite({
  implementations, knownBad, contract: draftsContract, acceptance: saveDraftTests, regressions, runSteps, search,
})
