/**
 * Implementations with one fault each, for ../guard.test.ts. All start from `first`, saved at revision 1.
 * They do not replace a required stage under inferOS/tooling/, which only a maintainer can change.
 */
import {
  createDrafts, type Drafts, type DraftsOptions, type DraftStore, type DraftTransaction, type SaveDraftInput,
} from '../../../domains/drafts/adapter.ts'
import type { SaveDraftResult } from '../../../domains/drafts/index.ts'
import type { Check, Rule, Step } from '../../../libs/decision-trace/index.ts'

export const first: SaveDraftInput = {
  draftId: 'notes', expectedRevision: 0, operationKey: 'key-1', title: 'Notes', body: 'one',
}
export const second: SaveDraftInput = { ...first, expectedRevision: 1, operationKey: 'key-2', body: 'two' }
export const saved = (revision: number): SaveDraftResult => ({ ok: true, revision })
export const stale: SaveDraftResult = { ok: false, error: { code: 'stale_revision', currentRevision: 1 } }
export const denied: SaveDraftResult = { ok: false, error: { code: 'denied' } }

export interface Fault {
  /** The rule that must stop it, with where that rule is enforced and what it protects. */
  stoppedBy: [Rule, Step, Check]
  implement: (store: DraftStore, options: DraftsOptions) => Drafts
  /** `second` unless given. */
  input?: SaveDraftInput
  /** What the real implementation answers to the same input. Revision 2 unless given. */
  corrected?: SaveDraftResult
  /** Makes the store fail, for example at the second write. */
  failStore?: (store: DraftStore) => DraftStore
}

const ONCE: Fault['stoppedBy'] = ['save.once', 'persistence', 'DRAFT-001']
const NEXT: Fault['stoppedBy'] = ['revision.next', 'persistence', 'DRAFT-003']
const COMMITTED: Fault['stoppedBy'] = ['success.committed', 'outcome', 'DRAFT-001']
const PERMISSION: Fault['stoppedBy'] = ['permission.granted', 'permission', 'DRAFT-004']
const NO_WRITE: Fault['stoppedBy'] = ['refusal.no_write', 'persistence', 'DRAFT-003']

const loadDraft = async () => undefined

/** Asks for permission and then does `work`, right or wrong. */
const saving = (work: (tx: DraftTransaction, input: SaveDraftInput) => SaveDraftResult): Fault['implement'] =>
  (store, { maySave }) => ({
    saveDraft: async (input) => maySave(input.draftId) ? store.transact((tx) => work(tx, input)) : denied,
    loadDraft,
  })

export const put = (tx: DraftTransaction, { draftId, title, body }: SaveDraftInput, revision: number) =>
  tx.putDraft({ draftId, revision, title, body })

const remember = (tx: DraftTransaction, request: SaveDraftInput, revision = 2) =>
  tx.recordOperation({ request, revision })

/** Reads and writes the draft properly, then goes wrong in `rest`. */
const savingThen = (rest: (tx: DraftTransaction, input: SaveDraftInput) => void, result = saved(2)) =>
  saving((tx, input) => {
    tx.findDraft(input.draftId)
    put(tx, input, 2)
    rest(tx, input)
    return result
  })

/** The real implementation, with its error replaced by an answer. */
const answering = (result: SaveDraftResult): Fault['implement'] => (store, options) => {
  const drafts = createDrafts(store, options)
  return { ...drafts, saveDraft: (input) => drafts.saveDraft(input).catch(() => result) }
}

export const faults: Record<string, Fault> = {
  'writes and then refuses': { stoppedBy: NO_WRITE, implement: savingThen(remember, stale) },
  'never asks for permission': {
    stoppedBy: PERMISSION,
    implement: (store) => savingThen(remember)(store, { maySave: () => true }),
  },
  'writes to a draft nobody allowed': {
    stoppedBy: PERMISSION,
    implement: saving((tx, input) => {
      tx.findDraft('another')
      put(tx, { ...input, draftId: 'another' }, 1)
      return saved(1)
    }),
  },
  'does not remember the key': { stoppedBy: ONCE, implement: savingThen(() => {}) },
  'writes the draft twice': { stoppedBy: ONCE, implement: savingThen((tx, input) => put(tx, input, 2)) },
  'remembers the key twice': {
    stoppedBy: ONCE,
    implement: savingThen((tx, input) => {
      remember(tx, input)
      remember(tx, input)
    }),
  },
  'remembers another key': {
    stoppedBy: ONCE, implement: savingThen((tx, input) => remember(tx, { ...input, operationKey: 'other' })),
  },
  'remembers another revision': { stoppedBy: ONCE, implement: savingThen((tx, input) => remember(tx, input, 1)) },
  'remembers a save it did not write': {
    stoppedBy: ONCE,
    implement: saving((tx, input) => {
      tx.findDraft(input.draftId)
      remember(tx, input)
      return saved(2)
    }),
  },
  'saves again on a retry': {
    stoppedBy: ONCE, input: first, corrected: saved(1),
    implement: saving((tx, input) => {
      tx.findOperation(input.operationKey)
      put(tx, input, 2)
      return saved(2)
    }),
  },
  'answers a reused key as if it were a retry': {
    stoppedBy: ['replay.same_request', 'persistence', 'DRAFT-002'], input: { ...first, title: 'Other' },
    corrected: { ok: false, error: { code: 'operation_conflict' } },
    implement: saving((tx, input) => saved(tx.findOperation(input.operationKey)?.revision ?? 0)),
  },
  'answers a retry with another revision': {
    stoppedBy: COMMITTED, input: first, corrected: saved(1),
    implement: saving((tx, input) => {
      tx.findOperation(input.operationKey)
      return saved(7)
    }),
  },
  'skips a revision': {
    stoppedBy: NEXT,
    implement: saving((tx, input) => {
      tx.findDraft(input.draftId)
      put(tx, input, 3)
      return saved(3)
    }),
  },
  'overwrites a newer revision': {
    stoppedBy: NEXT, input: { ...second, expectedRevision: 0 }, corrected: stale,
    implement: saving((tx, input) => {
      tx.findDraft(input.draftId)
      put(tx, input, 1)
      return saved(1)
    }),
  },
  'does not look at the current revision': {
    stoppedBy: NEXT,
    implement: saving((tx, input) => {
      put(tx, input, 2)
      return saved(2)
    }),
  },
  'looks at the revision of another draft': {
    stoppedBy: NEXT, input: { ...second, expectedRevision: 0 }, corrected: stale,
    implement: saving((tx, input) => {
      tx.findDraft('another')
      put(tx, input, 1)
      return saved(1)
    }),
  },
  'claims a save that never happened': { stoppedBy: COMMITTED, implement: saving(() => saved(2)) },
  'claims a save without opening the store': {
    stoppedBy: COMMITTED,
    implement: (_store, { maySave }) => ({
      async saveDraft(input) {
        maySave(input.draftId)
        return saved(2)
      },
      loadDraft,
    }),
  },
  'answers with the wrong revision': { stoppedBy: COMMITTED, implement: savingThen(remember, saved(3)) },
  'claims success after its second write failed': {
    stoppedBy: COMMITTED, failStore: (store) => failOnWrite(store, 2), implement: answering(saved(2)),
  },
  'claims success after its commit failed': {
    stoppedBy: COMMITTED, failStore: failOnCommit, implement: answering(saved(2)),
  },
  'calls a failed second write a refusal': {
    stoppedBy: NO_WRITE, failStore: (store) => failOnWrite(store, 2), implement: answering(stale),
  },
  'hides the violation from the transaction': {
    stoppedBy: NEXT,
    implement: saving((tx, input) => {
      try {
        put(tx, input, 9)
      } catch {
        // Carries on as if nothing were wrong.
      }
      return stale
    }),
  },
  'tries again after a violation': {
    stoppedBy: NEXT,
    implement: saving((tx, input) => {
      tx.findDraft(input.draftId)
      try {
        put(tx, input, 9)
      } catch {
        put(tx, input, 2)
        remember(tx, input)
      }
      return saved(2)
    }),
  },
  'hides that it never asked for permission': {
    stoppedBy: PERMISSION,
    implement: (store) => ({
      saveDraft: async (input) => {
        try {
          return store.transact((tx) => (tx.findDraft(input.draftId), stale))
        } catch {
          return denied
        }
      },
      loadDraft,
    }),
  },
  'hides the violation from the caller': {
    stoppedBy: NEXT,
    implement: (store, options) => {
      const drafts = saving((tx, input) => {
        put(tx, input, 9)
        return saved(9)
      })(store, options)
      return { ...drafts, saveDraft: (input) => drafts.saveDraft(input).catch(() => denied) }
    },
  },
  'stores input that is not valid': {
    stoppedBy: ['input.valid', 'validation', 'DRAFT-003'], input: { ...second, title: ' ' },
    corrected: { ok: false, error: { code: 'invalid_payload', issues: [{ path: 'title', message: 'Title cannot be blank' }] } },
    implement: savingThen(remember),
  },
  'refuses before its transaction has answered': {
    stoppedBy: COMMITTED,
    implement: (store, { maySave }) => ({
      async saveDraft(input) {
        maySave(input.draftId)
        return store.transact(async (tx) => tx.findDraft(input.draftId)).then(() => stale)
      },
      loadDraft,
    }),
  },
  'finishes its work after the transaction': {
    stoppedBy: COMMITTED,
    implement: (store, { maySave }) => ({
      async saveDraft(input) {
        maySave(input.draftId)
        return store.transact(async (tx) => {
          tx.findDraft(input.draftId)
          return saved(2)
        })
      },
      loadDraft,
    }),
  },
}

/** Throws on the nth write from now, before it reaches the store. */
export function failOnWrite(store: DraftStore, nth: number): DraftStore {
  let writes = 0
  const failing = <Input>(write: (input: Input) => void) => (input: Input) => {
    writes += 1
    if (writes === nth) throw new Error('disk full')
    write(input)
  }
  return {
    ...store,
    transact: (work) => store.transact((tx) =>
      work({ ...tx, putDraft: failing(tx.putDraft), recordOperation: failing(tx.recordOperation) })),
  }
}

/** Undoes the transaction once its work is done. */
export function failOnCommit(store: DraftStore): DraftStore {
  return {
    ...store,
    transact: (work) => store.transact((tx) => {
      work(tx)
      throw new Error('commit failed')
    }),
  }
}
