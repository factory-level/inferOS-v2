// The tests that mutation testing judges (stryker.config.json). They must catch a change to the
// domain by themselves, so checks of the tests' own machinery stay in regressions.test.ts.
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { allowAll, type SaveDraftInput } from '../../domains/drafts/index.ts'
import { implementations } from '../deep-interfaces/subjects.ts'
import { regressions } from './regressions.ts'
import { RUN_OPTIONS } from './search.ts'
import { matchesModel } from './steps.ts'

it('lets every caller save when everyone is allowed', () => {
  expect(allowAll()).toBe(true)
})

describe.each(Object.entries(implementations))('drafts on %s', (_name, open) => {
  it('does what the model does, whatever the steps', async () => {
    await fc.assert(matchesModel(open), {
      ...RUN_OPTIONS, examples: regressions.map(({ steps }): [typeof steps] => [steps]),
    })
  }, 120_000)

  it('accepts the longest values allowed', async () => {
    const session = open()
    const input: SaveDraftInput = {
      draftId: 'd'.repeat(128),
      expectedRevision: 0,
      operationKey: 'k'.repeat(128),
      title: 't'.repeat(200),
      body: 'b'.repeat(100_000),
    }
    try {
      expect(await session.drafts.saveDraft(input)).toEqual({ ok: true, revision: 1 })
      expect(await session.drafts.loadDraft(input.draftId)).toEqual({
        draftId: input.draftId, revision: 1, title: input.title, body: input.body,
      })
    } finally {
      session.close()
    }
  })
})
