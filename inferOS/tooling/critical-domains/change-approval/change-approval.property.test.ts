// The tests that mutation testing judges. They must catch a change to the domain by themselves.
import * as fc from 'fast-check'
import { describe, it } from 'vitest'
import { RUN_OPTIONS } from '../../test-the-tests/search.ts'
import { regressions } from './regressions.ts'
import { namesTheFirstFault } from './steps.ts'
import { implementations } from './subjects.ts'

describe.each(Object.entries(implementations))('the release decision on %s', (_name, open) => {
  it('releases when nothing is wrong, and names the first fault when something is', async () => {
    await fc.assert(namesTheFirstFault(open), {
      ...RUN_OPTIONS, examples: regressions.map(({ steps }): [typeof steps] => [steps]),
    })
  }, 120_000)
})
