// The rules of a save, checked on the real stores with working and faulty implementations.
import { describe, expect, it } from 'vitest'
import {
  createDrafts, guardDrafts, type Drafts, type DraftsOptions, type DraftStore, type DraftTransaction, type SaveDraftInput,
} from '../../domains/drafts/adapter.ts'
import { allowAll, type SaveDraftResult } from '../../domains/drafts/index.ts'
import {
  createTracer, InvariantViolation, outcomeOf, type Check, type DecisionEvent, type OperationTrace, type Rule, type Step,
  type TraceSink,
} from '../../libs/decision-trace/index.ts'
import { createMemorySink } from '../decision-trace/sinks.ts'
import { createMemoryDraftStore, type MemoryDraftState } from './memory.ts'
import { createSqliteDraftStore, openDraftDatabase } from './sqlite.ts'

// Each fault below is one faulty implementation. All start from `first`, saved at revision 1. They do not
// replace a required stage under inferOS/tooling/, which only a maintainer can change.

const first: SaveDraftInput = {
  draftId: 'notes', expectedRevision: 0, operationKey: 'key-1', title: 'Notes', body: 'one',
}
const second: SaveDraftInput = { ...first, expectedRevision: 1, operationKey: 'key-2', body: 'two' }
const saved = (revision: number): SaveDraftResult => ({ ok: true, revision })
const stale: SaveDraftResult = { ok: false, error: { code: 'stale_revision', currentRevision: 1 } }
const denied: SaveDraftResult = { ok: false, error: { code: 'denied' } }

interface Fault {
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

const put = (tx: DraftTransaction, { draftId, title, body }: SaveDraftInput, revision: number) =>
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

const faults: Record<string, Fault> = {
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
  'replaces a receipt after skipping the operation lookup': {
    stoppedBy: ONCE, input: { ...second, operationKey: first.operationKey },
    corrected: { ok: false, error: { code: 'operation_conflict' } },
    implement: savingThen(remember),
  },
  'claims a replay with the receipt of another key': {
    stoppedBy: ['replay.same_request', 'persistence', 'DRAFT-002'],
    input: { ...first, operationKey: second.operationKey }, corrected: stale,
    implement: saving((tx) => saved(tx.findOperation(first.operationKey)?.revision ?? 0)),
  },
  'trusts a mismatched receipt returned by storage': {
    stoppedBy: ['replay.same_request', 'persistence', 'DRAFT-002'],
    input: { ...first, operationKey: second.operationKey }, corrected: stale,
    failStore: (store) => ({
      ...store,
      transact: (work) => store.transact((tx) => work({ ...tx, findOperation: () => tx.findOperation(first.operationKey) })),
    }),
    implement: saving((tx, input) => saved(tx.findOperation(input.operationKey)?.revision ?? 0)),
  },
  'catches a wrong-key lookup after writing both records and tries to commit': {
    stoppedBy: ['replay.same_request', 'persistence', 'DRAFT-002'],
    implement: savingThen((tx, input) => {
      remember(tx, input)
      try {
        tx.findOperation(first.operationKey)
      } catch {
        // Returning an otherwise valid receipt must still roll back both writes.
      }
    }),
  },
  'swallows the second write failure inside the transaction': {
    stoppedBy: ONCE, failStore: (store) => failOnWrite(store, 2),
    implement: savingThen((tx, input) => {
      try {
        remember(tx, input)
      } catch {
        // A draft without its receipt must roll back, even if the caller reports success.
      }
    }),
  },
  'keeps working after a failed write inside the transaction': {
    stoppedBy: ONCE, failStore: (store) => failOnWrite(store, 1),
    implement: saving((tx, input) => {
      tx.findDraft(input.draftId)
      try {
        put(tx, input, 2)
      } catch {
        put(tx, input, 2)
      }
      remember(tx, input)
      return saved(2)
    }),
  },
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
  'remembers another text, so that an honest retry would be refused': {
    stoppedBy: ONCE, implement: savingThen((tx, input) => remember(tx, { ...input, body: 'other' })),
  },
  'stores another title than it was given': {
    stoppedBy: ONCE,
    implement: saving((tx, input) => {
      tx.findDraft(input.draftId)
      put(tx, { ...input, title: 'Other' }, 2)
      remember(tx, input)
      return saved(2)
    }),
  },
  'stores another body than it was given': {
    stoppedBy: ONCE,
    implement: saving((tx, input) => {
      tx.findDraft(input.draftId)
      put(tx, { ...input, body: 'other' }, 2)
      remember(tx, input)
      return saved(2)
    }),
  },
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
function failOnWrite(store: DraftStore, nth: number): DraftStore {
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
function failOnCommit(store: DraftStore): DraftStore {
  return {
    ...store,
    transact: (work) => store.transact((tx) => {
      work(tx)
      throw new Error('commit failed')
    }),
  }
}

const stores: Record<string, () => { store: DraftStore; snapshot: () => unknown }> = {
  memory() {
    const state: MemoryDraftState = { drafts: new Map(), operations: new Map() }
    return { store: createMemoryDraftStore(state), snapshot: () => structuredClone(state) }
  },
  sqlite() {
    const db = openDraftDatabase(':memory:')
    return {
      store: createSqliteDraftStore(db),
      snapshot: () => ['drafts', 'draft_operations'].map((table) => db.prepare(`SELECT * FROM ${table}`).all()),
    }
  },
}

/** IDs 1, 2, 3… and a clock that moves 1 ms at each look. */
function createTestTracer(sink: TraceSink) {
  let ids = 0
  let time = 0
  return createTracer({
    now: () => (time += 1),
    newId: () => `00000000-0000-4000-8000-${String((ids += 1)).padStart(12, '0')}`,
    sink,
  })
}

function traced() {
  const { events, ...sink } = createMemorySink()
  const tracer = createTestTracer(sink)
  const of = (trace: OperationTrace) => events.filter((event) => event.correlationId === trace.correlationId)
  return { tracer, of }
}

/** One line per event: name, rule, status, reason and reads/writes/queries/effects. */
const summary = (events: readonly DecisionEvent[]) =>
  events.map(({ event, rule, status, reason, counters: { reads, writes, queries, effects } }) =>
    `${event} ${rule} ${status} ${reason} ${reads}/${writes}/${queries}/${effects}`)

const fail = (message: string) => (): never => {
  throw new Error(message)
}

describe.each(Object.entries(stores))('on %s', (name, open) => {
  const seeded = async () => {
    const { store, snapshot } = open()
    await createDrafts(store, { maySave: allowAll }).saveDraft(first)
    const before = snapshot()
    return { store, expectUnchanged: () => expect(snapshot()).toEqual(before) }
  }

  describe.each(Object.entries(faults))('an implementation that %s', (_name, fault) => {
    const { implement, stoppedBy: [rule, step, check], input = second, corrected = saved(2), failStore } = fault
    const guard = (store: DraftStore) =>
      guardDrafts(implement, failStore ? failStore(store) : store, { maySave: allowAll })

    it('is stopped, keeps nothing and says which rule broke', async () => {
      const { store, expectUnchanged } = await seeded()
      const { tracer, of } = traced()
      const trace = tracer.begin('draft.save')
      await expect(guard(store).saveDraft(input, trace)).rejects.toThrow(new InvariantViolation(rule))
      expectUnchanged()
      expect(of(trace).filter(({ event }) => event === 'invariant.failed'))
        .toMatchObject([{ rule, step, check, status: 'failed', reason: 'invariant' }])
      expect(of(trace).at(-1)).toMatchObject({ event: 'operation.outcome', status: 'failed', reason: 'invariant' })
      expect(outcomeOf(of(trace), trace.correlationId)).toBe('failed')
      const validated = of(trace).filter(({ event }) => event === 'decision.validation')
      expect(validated.length).toBeLessThanOrEqual(rule === 'input.valid' ? 0 : 1)
    })

    it('is stopped without a trace too', async () => {
      const { store, expectUnchanged } = await seeded()
      const drafts = guard(store)
      await expect(drafts.saveDraft(input)).rejects.toThrow(new InvariantViolation(rule))
      expectUnchanged()
      expect(drafts.untracedCalls()).toBe(1)
    })

    it('passes once corrected', async () => {
      const { store } = await seeded()
      expect(await createDrafts(store, { maySave: allowAll }).saveDraft(input)).toEqual(corrected)
    })
  })

  it('stops a success for a denied caller, before the store is read', async () => {
    const { tracer, of } = traced()
    const trace = tracer.begin('draft.save')
    const drafts = guardDrafts(
      () => ({ saveDraft: async () => saved(1), loadDraft: async () => undefined }), open().store, { maySave: () => false })
    await expect(drafts.saveDraft(first, trace)).rejects.toThrow(new InvariantViolation('permission.granted'))
    expect(of(trace).at(-1)?.counters).toEqual({ reads: 0, writes: 0, queries: 0, effects: 0 })
  })

  it.each([
    ['a new save, which stays because it is already committed', second, 1],
    ['a replayed save', first, 0],
  ] as const)('does not let %s be called refused', async (_case, input, effects) => {
    const { store } = await seeded()
    const { tracer, of } = traced()
    const trace = tracer.begin('draft.save')
    const drafts = guardDrafts((inner, options) => {
      const real = createDrafts(inner, options)
      return { ...real, saveDraft: (request) => real.saveDraft(request).then(() => stale) }
    }, store, { maySave: allowAll })
    await expect(drafts.saveDraft(input, trace)).rejects.toThrow(new InvariantViolation('refusal.no_write'))
    expect(of(trace).at(-1)).toMatchObject({ status: 'failed', counters: { effects } })
  })

  it.each(['putDraft', 'recordOperation'])('stops a load that calls %s', async (method) => {
    const { store, expectUnchanged } = await seeded()
    const { tracer, of } = traced()
    const trace = tracer.begin('draft.load')
    const drafts = guardDrafts((inner) => ({
      saveDraft: async () => denied,
      loadDraft: async () => inner.transact((tx) => {
        try {
          if (method === 'putDraft') put(tx, first, 5)
          else tx.recordOperation({ request: second, revision: 5 })
        } catch {
          // Carries on as if nothing were wrong.
        }
        return undefined
      }),
    }), store, { maySave: allowAll })
    await expect(drafts.loadDraft('notes', trace)).rejects.toThrow(new InvariantViolation('refusal.no_write'))
    expectUnchanged()
    expect(of(trace).map(({ event }) => event)).toEqual(['effect.persistence', 'invariant.failed', 'operation.outcome'])
    expect(of(trace).at(-1)?.counters).toMatchObject({ writes: 1, effects: 0 })
  })

  // Half of a surrogate pair, such as an emoji cut in two. SQLite would store U+FFFD in its place.
  it.each(['draftId', 'operationKey', 'title', 'body'] as const)('refuses half a character in %s, and keeps a whole one', async (field) => {
    const { store, expectUnchanged } = await seeded()
    const drafts = createDrafts(store, { maySave: allowAll })
    for (const half of ['cut \ud83d', '\ude00 cut']) {
      expect(await drafts.saveDraft({ ...second, [field]: half })).toEqual({
        ok: false, error: { code: 'invalid_payload', issues: [{ path: field, message: 'Contains half a character' }] },
      })
    }
    expectUnchanged()
    const whole = { ...first, draftId: 'whole', operationKey: 'key-3', [field]: 'whole \ud83d\ude00' }
    expect(await drafts.saveDraft(whole)).toEqual(saved(1))
    expect(await drafts.loadDraft(whole.draftId)).toEqual({ draftId: whole.draftId, revision: 1, title: whole.title, body: whole.body })
  })

  it('does not let permission for one draft reach another whose ID is stored as the same text', async () => {
    const { store, snapshot } = open()
    const owned = { ...first, draftId: 'D-\ufffd' }
    expect(await createDrafts(store, { maySave: allowAll }).saveDraft(owned)).toEqual(saved(1))
    const before = snapshot()
    const other = createDrafts(store, { maySave: (draftId) => draftId === 'D-\ud800' })
    expect(await other.saveDraft({ ...second, draftId: 'D-\ud800' })).toMatchObject({ error: { code: 'invalid_payload' } })
    expect(await other.loadDraft('D-\ud800')).toBeUndefined()
    expect(snapshot()).toEqual(before)
  })

  it('lets a load look up a key, and counts it', async () => {
    const { store } = await seeded()
    const { tracer, of } = traced()
    const trace = tracer.begin('draft.load')
    let found: number | undefined
    const drafts = guardDrafts((inner) => ({
      saveDraft: async () => denied,
      loadDraft: async () => inner.transact((tx) => {
        found = tx.findOperation('key-1')?.revision
        return undefined
      }),
    }), store, { maySave: allowAll })
    await drafts.loadDraft('notes', trace)
    expect(found).toBe(1)
    expect(of(trace).at(-1)).toMatchObject({ status: 'succeeded', counters: { reads: 1, writes: 0 } })
  })

  it('reports each decision with its counts', async () => {
    // The memory store runs no statements, so it cannot count them.
    const q = (queries: number) => (name === 'sqlite' ? queries : null)
    let allowed = true
    const drafts = createDrafts(open().store, { maySave: () => allowed })
    const { tracer, of } = traced()
    const save = async (input: SaveDraftInput) => {
      const trace = tracer.begin('draft.save')
      await drafts.saveDraft(input, trace)
      expect(of(trace).map(({ sequence }) => sequence)).toEqual(of(trace).map((_event, index) => index + 1))
      return summary(of(trace))
    }
    const valid = 'decision.validation input.valid succeeded ok 0/0/0/0'
    const allowedTo = 'decision.permission permission.granted succeeded ok 0/0/0/0'

    expect(await save(first)).toEqual([valid, allowedTo,
      `effect.persistence save.once succeeded ok 2/2/${q(4)}/1`,
      `operation.outcome success.committed succeeded ok 2/2/${q(4)}/1`])
    expect(await save(first)).toEqual([valid, allowedTo,
      `effect.persistence save.once succeeded replayed 1/0/${q(1)}/0`,
      `operation.outcome success.committed succeeded replayed 1/0/${q(1)}/0`])
    expect(await save({ ...first, body: 'other' })).toEqual([valid, allowedTo,
      `effect.persistence replay.same_request refused operation_conflict 1/0/${q(1)}/0`,
      `operation.outcome refusal.no_write refused operation_conflict 1/0/${q(1)}/0`])
    expect(await save({ ...first, operationKey: 'late' })).toEqual([valid, allowedTo,
      `effect.persistence revision.next refused stale_revision 2/0/${q(2)}/0`,
      `operation.outcome refusal.no_write refused stale_revision 2/0/${q(2)}/0`])
    expect(await save({ ...first, title: '' })).toEqual([
      'decision.validation input.valid refused invalid_payload 0/0/0/0',
      'operation.outcome refusal.no_write refused invalid_payload 0/0/0/0'])
    allowed = false
    expect(await save(first)).toEqual([valid,
      'decision.permission permission.granted refused denied 0/0/0/0',
      'operation.outcome refusal.no_write refused denied 0/0/0/0'])

    const load = tracer.begin('draft.load')
    expect(await drafts.loadDraft('notes', load)).toEqual({ draftId: 'notes', revision: 1, title: 'Notes', body: 'one' })
    expect(summary(of(load))).toEqual([
      `effect.persistence load.read succeeded ok 1/0/${q(1)}/0`,
      `operation.outcome load.read succeeded ok 1/0/${q(1)}/0`])
    expect(drafts.untracedCalls()).toBe(0)
    await drafts.loadDraft('notes')
    expect(drafts.untracedCalls()).toBe(1)
  })

  it('measures each step and the whole call', async () => {
    const { tracer, of } = traced()
    const trace = tracer.begin('draft.save')
    await createDrafts(open().store, { maySave: allowAll }).saveDraft(first, trace)
    const times = of(trace).map(({ latencyMs }) => latencyMs ?? 0)
    expect(times).toHaveLength(4)
    expect(Math.min(...times)).toBeGreaterThanOrEqual(1)
    expect(times.at(-1)).toBeGreaterThan(Math.max(...times.slice(0, -1)))
  })

  it.each([
    ['write 1', 1, 2, (store: DraftStore) => failOnWrite(store, 1)],
    ['write 2', 2, 3, (store: DraftStore) => failOnWrite(store, 2)],
    ['the commit', 2, 4, failOnCommit],
  ] as const)('leaves nothing behind when %s fails, does not claim to know, and recovers', async (_step, writes, queries, failing) => {
    const { store, expectUnchanged } = await seeded()
    const drafts = createDrafts(failing(store), { maySave: allowAll })
    const { tracer, of } = traced()
    const failed = tracer.begin('draft.save')
    await expect(drafts.saveDraft(second, failed)).rejects.toThrow(/disk full|commit failed/)
    expectUnchanged()
    expect(of(failed).slice(-2)).toMatchObject([
      { event: 'effect.persistence', status: 'unknown', reason: 'storage_error', counters: { writes, queries: name === 'sqlite' ? queries : null, effects: null } },
      { event: 'operation.outcome', status: 'unknown', reason: 'storage_error', counters: { effects: null } },
    ])

    const retry = tracer.begin('draft.save', failed)
    expect(await createDrafts(store, { maySave: allowAll }).saveDraft(second, retry)).toEqual(saved(2))
    expect(of(retry).at(-1)).toMatchObject({ status: 'succeeded', retryOf: failed.correlationId, counters: { effects: 1 } })
  })

  it('reports a load that fails', async () => {
    const { tracer, of } = traced()
    const trace = tracer.begin('draft.load')
    const drafts = createDrafts({ transact: fail('disk gone') }, { maySave: allowAll })
    await expect(drafts.loadDraft('notes', trace)).rejects.toThrow('disk gone')
    expect(of(trace)).toMatchObject([
      { event: 'effect.persistence', rule: 'load.read', status: 'failed', reason: 'storage_error', counters: { effects: 0 } },
      { event: 'operation.outcome', status: 'failed', reason: 'storage_error', counters: { effects: 0 } },
    ])
  })

  it('stays closed when the permission check fails or gives no clear answer', async () => {
    const { store, expectUnchanged } = await seeded()
    const { tracer, of } = traced()
    const trace = tracer.begin('draft.save')
    const failing = createDrafts(store, { maySave: fail('directory down') })
    await expect(failing.saveDraft(second, trace)).rejects.toThrow('directory down')
    expect(of(trace).slice(-2)).toMatchObject([
      { event: 'decision.permission', status: 'failed', reason: 'permission_error' },
      { event: 'operation.outcome', status: 'failed', reason: 'permission_error', counters: { reads: 0, effects: 0 } },
    ])

    const truthy: DraftsOptions = { maySave: allowAll }
    Object.assign(truthy, { maySave: async () => false })
    expect(await createDrafts(store, truthy).saveDraft(second)).toEqual(denied)
    expectUnchanged()
  })

  it('refuses a retry once access is revoked after a lost answer, and links the two', async () => {
    const { store, snapshot } = open()
    let allowed = true
    const drafts = createDrafts(store, { maySave: () => allowed })
    const { tracer, of } = traced()
    const lost = tracer.begin('draft.save')
    await drafts.saveDraft(first, lost)
    lost.visible('unknown', 'no_response')
    const before = snapshot()

    allowed = false
    const retry = tracer.begin('draft.save', lost)
    expect(await drafts.saveDraft(first, retry)).toEqual(denied)
    expect(snapshot()).toEqual(before)
    expect(outcomeOf(of(lost), lost.correlationId)).toBe('succeeded')
    expect(of(retry).at(-1)).toMatchObject({
      status: 'refused', reason: 'denied', retryOf: lost.correlationId,
      counters: { reads: 0, writes: 0, queries: 0, effects: 0 },
    })
  })

  // The accepted window in docs/decision-trace.md: this shows it, so that closing it changes a test.
  it('still finishes a save whose permission is revoked after the check', async () => {
    const { store } = open()
    let allowed = true
    const drafts = createDrafts({
      ...store,
      transact(work) {
        allowed = false
        return store.transact(work)
      },
    }, { maySave: () => allowed })
    expect(await drafts.saveDraft(first)).toEqual(saved(1))
    expect(await drafts.saveDraft(first)).toEqual(denied)
  })

  const reentered: SaveDraftInput = { ...first, draftId: 'from-sink', operationKey: 'from-sink' }
  const sinks: Record<string, (drafts: Drafts) => TraceSink> = {
    throws: () => ({ write: fail('sink down') }),
    rejects: () => ({ write: async () => fail('sink down')() }),
    'never settles': () => ({ write: () => new Promise(() => {}) }),
    'changes the event': () => ({ write: (event) => void Object.assign(event, { status: 'succeeded' }) }),
    'saves by itself': (drafts) => ({ write: async () => void (await drafts.saveDraft(reentered)) }),
  }

  it.each(Object.entries(sinks))('gives the same answers when the sink %s', async (_name, createSink) => {
    const run = async (withTrace: boolean) => {
      const { store, snapshot } = open()
      let allowed = true
      const drafts = createDrafts(failOnWrite(store, 4), { maySave: () => allowed })
      const others = createDrafts(store, { maySave: allowAll })
      const tracer = createTestTracer(createSink(others))
      const answers: unknown[] = []
      const save = async (input: SaveDraftInput) => {
        const trace = withTrace ? tracer.begin('draft.save') : undefined
        answers.push(await drafts.saveDraft(input, trace).catch(String))
      }
      await save(first)
      await others.saveDraft(reentered)
      await save(first)
      await save(second)
      await save(second)
      allowed = false
      await save(first)
      await save({ ...second, expectedRevision: 2, operationKey: 'key-3' })
      return { answers, stored: snapshot() }
    }
    const untraced = await run(false)
    expect(untraced.answers).toEqual([saved(1), saved(1), 'Error: disk full', saved(2), denied, denied])
    expect(await run(true)).toEqual(untraced)
  })

  const goodId = () => '00000000-0000-4000-8000-000000000001'
  const sources: [problem: string, now: () => number, newId: () => string][] = [
    ['clock throws', fail('no clock'), goodId],
    ['clock is not a number', () => Number.NaN, goodId],
    ['ID source throws', () => 1, fail('no IDs')],
    ['ID source gives something private', () => 1, () => 'token-1234'],
  ]
  it.each(sources)('saves when the %s', async (_problem, now, newId) => {
    const sink = createMemorySink()
    const trace = createTracer({ now, newId, sink }).begin('draft.save')
    expect(await createDrafts(open().store, { maySave: allowAll }).saveDraft(first, trace)).toEqual(saved(1))
    expect(sink.events).toHaveLength(4)
    expect(JSON.stringify(sink.events)).not.toContain('token-1234')
  })

  it('saves when the trace itself throws', async () => {
    const trace = traced().tracer.begin('draft.save')
    Object.assign(trace, { time: fail('trace down'), report: fail('trace down') })
    const drafts = createDrafts(open().store, { maySave: allowAll })
    expect(await drafts.saveDraft(first, trace)).toEqual(saved(1))
    expect(drafts.traceFailures()).toBeGreaterThan(0)
  })

  it('has no failures to count when nothing fails, traced or not', async () => {
    const drafts = createDrafts(open().store, { maySave: allowAll })
    await drafts.saveDraft(first)
    await drafts.saveDraft(first, traced().tracer.begin('draft.save'))
    expect(drafts.traceFailures()).toBe(0)
  })

  it.each([[false, 0], [true, 1]])('reports an implementation that crashes, after a commit: %s', async (commits, effects) => {
    const { store } = await seeded()
    const { tracer, of } = traced()
    const trace = tracer.begin('draft.save')
    const drafts = guardDrafts((inner, options) => ({
      async saveDraft(input) {
        if (commits) await createDrafts(inner, options).saveDraft(input)
        throw new Error('bug')
      },
      loadDraft: async () => undefined,
    }), store, { maySave: allowAll })
    await expect(drafts.saveDraft(second, trace)).rejects.toThrow('bug')
    expect(of(trace).at(-1)).toMatchObject({
      event: 'operation.outcome', rule: 'success.committed', status: 'failed', reason: 'internal_error', counters: { effects },
    })
  })

  it('saves when statements cannot be counted', async () => {
    const { tracer, of } = traced()
    const trace = tracer.begin('draft.save')
    const store = { ...open().store, countQueries: fail('no counter') }
    expect(await createDrafts(store, { maySave: allowAll }).saveDraft(first, trace)).toEqual(saved(1))
    expect(of(trace).at(-1)?.counters.queries).toBeNull()
  })
})
