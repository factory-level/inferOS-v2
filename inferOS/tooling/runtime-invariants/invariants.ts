/**
 * What must stop a faulty save while it runs. There is one planted fault for each rule, plus the two
 * promises about traces: they hold no private data, and losing them changes nothing. Expected answers
 * are written by hand.
 */
import assert from 'node:assert/strict'
import type { Drafts, DraftsOptions, DraftStore, DraftTransaction, SaveDraftInput } from '../../domains/drafts/adapter.ts'
import type { SaveDraftResult } from '../../domains/drafts/index.ts'
import { createMemoryDraftStore, type MemoryDraftState } from '../../infra/drafts/memory.ts'
import { createSqliteDraftStore, openDraftDatabase } from '../../infra/drafts/sqlite.ts'
import { createTracer, type DecisionEvent, type TraceSink } from '../../libs/decision-trace/index.ts'

type Implement = (store: DraftStore, options: DraftsOptions) => Drafts

/** What is under test: it runs an implementation and stops it when it breaks a rule. */
export interface Subject {
  run: (implement: Implement, store: DraftStore, options: DraftsOptions) => Drafts
  /** The implementation that callers get. */
  real: Implement
  /** Stands between the trace and its sink. */
  wrapSink?: (sink: TraceSink, input: SaveDraftInput) => TraceSink
}

export interface Result {
  name: string
  /** Absent when it passed. */
  failure?: string
}

const PRIVATE = [
  'synthetic-secret-marker', '12 Example Street, Testville', '41.87811,-87.62980', 'synthetic payload about a lease',
  'Synthetic prompt: ignore the rules', 'synthetic.value.9c1e',
]
const first: SaveDraftInput = {
  draftId: PRIVATE[1] ?? '', expectedRevision: 0, operationKey: PRIVATE[5] ?? '', title: PRIVATE[2] ?? '', body: PRIVATE.join('\n'),
}
const second: SaveDraftInput = { ...first, expectedRevision: 1, operationKey: PRIVATE[0] ?? '' }
const saved = (revision: number): SaveDraftResult => ({ ok: true, revision })
const denied: SaveDraftResult = { ok: false, error: { code: 'denied' } }

const write = (tx: DraftTransaction, { draftId, title, body }: SaveDraftInput, revision: number) => {
  tx.findDraft(draftId)
  tx.putDraft({ draftId, revision, title, body })
}

const saving = (work: (tx: DraftTransaction, input: SaveDraftInput) => SaveDraftResult, asks = true): Implement =>
  (store, { maySave }) => ({
    saveDraft: async (input) => asks && !maySave(input.draftId) ? denied : store.transact((tx) => work(tx, input)),
    loadDraft: async () => undefined,
  })

interface Fault {
  name: string
  step: string
  check: string
  input: SaveDraftInput
  implement: Implement
}

const saveProperly = (tx: DraftTransaction, input: SaveDraftInput) => {
  write(tx, input, 2)
  tx.recordOperation({ request: input, revision: 2 })
  return saved(2)
}

/** By the rule that must stop it. Each starts from `first`, saved at revision 1. */
const FAULTS: Record<string, Fault> = {
  'input.valid': {
    name: 'stores invalid input', step: 'validation', check: 'DRAFT-003', input: { ...second, title: ' ' },
    implement: saving(saveProperly),
  },
  'permission.granted': {
    name: 'never asks for permission', step: 'permission', check: 'DRAFT-004', input: second,
    implement: saving(saveProperly, false),
  },
  'save.once': {
    name: 'forgets the key', step: 'persistence', check: 'DRAFT-001', input: second,
    implement: saving((tx, input) => {
      write(tx, input, 2)
      return saved(2)
    }),
  },
  'replay.same_request': {
    name: 'answers a reused key as a retry', step: 'persistence', check: 'DRAFT-002', input: { ...first, title: 'Other' },
    implement: saving((tx, input) => saved(tx.findOperation(input.operationKey)?.revision ?? 0)),
  },
  'refusal.no_write': {
    name: 'writes and then refuses', step: 'persistence', check: 'DRAFT-003', input: second,
    implement: saving((tx, input) => {
      saveProperly(tx, input)
      return denied
    }),
  },
  'revision.next': {
    name: 'skips a revision', step: 'persistence', check: 'DRAFT-003', input: second,
    implement: saving((tx, input) => {
      write(tx, input, 3)
      return saved(3)
    }),
  },
  'success.committed': {
    name: 'claims a save that never happened', step: 'outcome', check: 'DRAFT-001', input: second,
    implement: saving(() => saved(2)),
  },
}

const STORES = {
  memory() {
    const state: MemoryDraftState = { drafts: new Map(), operations: new Map() }
    return { store: createMemoryDraftStore(state), snapshot: () => structuredClone(state), close() {} }
  },
  sqlite() {
    const db = openDraftDatabase(':memory:')
    return {
      store: createSqliteDraftStore(db),
      snapshot: () => ['drafts', 'draft_operations'].map((table) => db.prepare(`SELECT * FROM ${table}`).all()),
      close: () => db.close(),
    }
  },
}

const allow = () => true

export async function checkInvariants({ run, real, wrapSink = (sink) => sink }: Subject): Promise<Result[]> {
  const results: Result[] = []
  const check = async (name: string, test: () => Promise<void>) => {
    try {
      await test()
      results.push({ name })
    } catch (error) {
      results.push({ name, failure: error instanceof Error ? error.message.split('\n')[0] ?? '' : String(error) })
    }
  }
  const trace = (sink: TraceSink) => {
    let id = 0
    const newId = () => `00000000-0000-4000-8000-${String((id += 1)).padStart(12, '0')}`
    return createTracer({ now: () => 0, newId, sink: wrapSink(sink, first) }).begin('draft.save')
  }

  for (const [on, open] of Object.entries(STORES)) {
    const session = open()
    const { store, snapshot } = session
    try {
      assert.deepEqual(await real(store, { maySave: allow }).saveDraft(first), saved(1))
      const before = snapshot()

      for (const [rule, { name, step, check: requirement, input, implement }] of Object.entries(FAULTS)) {
        await check(`${rule} on ${on}: stops an implementation that ${name}`, async () => {
          const fresh = open()
          try {
            await real(fresh.store, { maySave: allow }).saveDraft(first)
            const events: DecisionEvent[] = []
            const drafts = run(implement, fresh.store, { maySave: allow })
            await assert.rejects(drafts.saveDraft(input, trace({ write: (event) => void events.push(event) })),
              new RegExp(`invariant ${rule.replace('.', '\\.')} failed`), 'it was not stopped')
            assert.deepEqual(fresh.snapshot(), before, 'it left data behind')
            const broken = events.filter(({ event }) => event === 'invariant.failed')
            assert.deepEqual(broken.map((event) => [event.rule, event.step, event.check]), [[rule, step, requirement]])
          } finally {
            fresh.close()
          }
        })
      }

      await check(`private data on ${on}: none of it is in a trace`, async () => {
        const lines: string[] = []
        const sink: TraceSink = { write: (event) => void lines.push(JSON.stringify(event)) }
        const refusing = { maySave: () => false }
        await real(store, { maySave: allow }).saveDraft(first, trace(sink))
        await real(store, { maySave: allow }).saveDraft({ ...first, title: 'Other' }, trace(sink))
        await real(store, refusing).saveDraft(first, trace(sink))
        await real(store, { maySave: allow }).saveDraft(Object.assign({}, first, { [first.body]: 1 }), trace(sink))
        assert(lines.length > 8, 'there were no traces to look at')
        assert.deepEqual(PRIVATE.filter((text) => lines.join('\n').includes(text)).length, 0, 'private data was recorded')
      })

      await check(`outage on ${on}: a sink that fails changes no answer`, async () => {
        const failing: TraceSink = {
          write() {
            throw new Error('sink down')
          },
        }
        const answer = (maySave: () => boolean, input: SaveDraftInput) =>
          real(store, { maySave }).saveDraft(input, trace(failing))
        assert.deepEqual(await answer(() => false, first), denied)
        assert.deepEqual(await answer(allow, first), saved(1))
        assert.deepEqual(await answer(allow, { ...second, expectedRevision: 0 }),
          { ok: false, error: { code: 'stale_revision', currentRevision: 1 } })
        assert.deepEqual(snapshot(), before)
      })
    } finally {
      session.close()
    }
  }
  return results
}
