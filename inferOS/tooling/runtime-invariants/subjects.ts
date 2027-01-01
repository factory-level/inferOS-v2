import { createDrafts, guardDrafts } from '../../domains/drafts/adapter.ts'
import type { Subject } from './invariants.ts'

/** The name the stage uses. */
export const REAL = 'drafts'

export const subjects: Record<string, Subject> = {
  [REAL]: { run: guardDrafts, real: createDrafts },
  // Broken on purpose: nothing watches the implementation.
  'bad-unguarded': { run: (implement, store, options) => implement(store, options), real: createDrafts },
  // Broken on purpose: the request is recorded with each event.
  'bad-leaky-trace': {
    run: guardDrafts,
    real: createDrafts,
    wrapSink: (sink, input) => ({ write: (event) => sink.write(Object.assign({}, event, { input })) }),
  },
}
