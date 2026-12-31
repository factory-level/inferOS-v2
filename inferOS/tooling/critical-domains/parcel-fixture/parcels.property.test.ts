// The tests that mutation testing judges. They must catch a change to the domain by themselves.
import * as fc from 'fast-check'
import { describe, it } from 'vitest'
import { RUN_OPTIONS } from '../../test-the-tests/search.ts'
import { regressions } from './regressions.ts'
import { matchesCount } from './steps.ts'
import { implementations } from './subjects.ts'

describe.each(Object.entries(implementations))('parcels on %s', (_name, open) => {
  it('keeps exactly what the count of hand-overs says, whatever the steps', async () => {
    await fc.assert(matchesCount(open), {
      ...RUN_OPTIONS, examples: regressions.map(({ steps }): [typeof steps] => [steps]),
    })
  }, 120_000)
})
