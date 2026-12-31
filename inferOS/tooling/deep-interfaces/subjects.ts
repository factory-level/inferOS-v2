import type { ContractSession } from './contract.ts'
import { allowAll, type SaveDraftResult } from '../../domains/drafts/index.ts'
import {
  createDrafts,
  type Drafts,
  type DraftsOptions,
  type DraftStore,
  type DraftTransaction,
} from '../../domains/drafts/adapter.ts'
import { createMemoryDraftStore, type MemoryDraftState } from '../../infra/drafts/memory.ts'
import { createSqliteDraftStore, openDraftDatabase } from '../../infra/drafts/sqlite.ts'

type Open = () => ContractSession

/** Implementations that must pass every contract case. */
export const implementations: Record<string, Open> = {
  memory: () => openMemory(),
  sqlite() {
    const db = openDraftDatabase(':memory:')
    const { store, failOnWrite } = withWriteFailures(createSqliteDraftStore(db))
    const { maySave, denySaves } = createPermission()
    return {
      drafts: createDrafts(store, { maySave }),
      failOnWrite,
      denySaves,
      snapshot: () => ({
        drafts: db.prepare('SELECT * FROM drafts ORDER BY draft_id').all(),
        operations: db.prepare('SELECT * FROM draft_operations ORDER BY operation_key').all(),
      }),
      close: () => db.close(),
    }
  },
}

/** Deliberately broken ones, each with the contract cases that must catch it. */
export const knownBad: Record<string, { open: Open; caughtBy: string[] }> = {
  'bad-ignores-revision': {
    open: () =>
      openMemory({
        breakDrafts: (drafts) => ({
          ...drafts,
          async saveDraft(input) {
            const current = await drafts.loadDraft(input.draftId)
            return drafts.saveDraft({ ...input, expectedRevision: current?.revision ?? 0 })
          },
        }),
      }),
    caughtBy: ['a stale revision is refused and writes nothing'],
  },
  'bad-accepts-invalid': {
    open: () =>
      openMemory({
        breakDrafts: (drafts) => ({
          ...drafts,
          async saveDraft(input) {
            const result = await drafts.saveDraft(input)
            const invalid = !result.ok && result.error.code === 'invalid_payload'
            return invalid
              ? drafts.saveDraft({
                  draftId: 'draft-1',
                  expectedRevision: 1,
                  operationKey: 'repaired',
                  title: 'Untitled',
                  body: '',
                })
              : result
          },
        }),
      }),
    caughtBy: ['an invalid payload is refused, names the field and writes nothing'],
  },
  'bad-partial-write': {
    open: () => openMemory({ breakStore: commitEachStepAlone }),
    caughtBy: ['a storage failure at any write leaves nothing behind and can be retried'],
  },
  'bad-forgets-key': {
    open: () =>
      openMemory({
        breakStore: (store) => ({
          transact: (work) => store.transact((tx) => work({ ...tx, recordOperation() {} })),
        }),
      }),
    caughtBy: [
      'a retry returns the first result and writes nothing, even after later saves',
      'reusing a key for a different save is refused and writes nothing',
    ],
  },
  'bad-hides-conflict': {
    open: () =>
      openMemory({
        breakDrafts: (drafts) => ({
          ...drafts,
          async saveDraft(input) {
            const result = await drafts.saveDraft(input)
            const conflict = !result.ok && result.error.code === 'operation_conflict'
            return conflict ? { ok: true, revision: 1 } : result
          },
        }),
      }),
    caughtBy: ['reusing a key for a different save is refused and writes nothing'],
  },
  'bad-skips-permission': {
    open: () => openMemory({ options: { maySave: allowAll } }),
    caughtBy: ['a denied save writes nothing and cannot replay an earlier result'],
  },
  'bad-replays-before-permission': {
    open: () => openMemory({ breakDrafts: answerRepeatsFromCache }),
    caughtBy: ['a denied save writes nothing and cannot replay an earlier result'],
  },
}

interface Breakage {
  breakStore?: (store: DraftStore) => DraftStore
  breakDrafts?: (drafts: Drafts) => Drafts
  options?: DraftsOptions
}

function openMemory({ breakStore = (s) => s, breakDrafts = (d) => d, options }: Breakage = {}): ContractSession {
  const state: MemoryDraftState = { drafts: new Map(), operations: new Map() }
  // A broken store sits outside the failures, so an injected failure hits one of its own commits.
  const { store, failOnWrite } = withWriteFailures(createMemoryDraftStore(state))
  const { maySave, denySaves } = createPermission()
  return {
    drafts: breakDrafts(createDrafts(breakStore(store), options ?? { maySave })),
    failOnWrite,
    denySaves,
    snapshot: () => structuredClone(state),
    close() {},
  }
}

function createPermission() {
  let allowed = true
  return {
    maySave: () => allowed,
    denySaves() {
      allowed = false
    },
  }
}

/** Remembers successes in front of the permission check. */
function answerRepeatsFromCache(drafts: Drafts): Drafts {
  const answers = new Map<string, SaveDraftResult>()
  return {
    ...drafts,
    async saveDraft(input) {
      const request = JSON.stringify(input)
      const answer = answers.get(request) ?? (await drafts.saveDraft(input))
      if (answer.ok) answers.set(request, answer)
      return answer
    },
  }
}

function withWriteFailures(store: DraftStore) {
  let writesLeft = Infinity
  const countWrite = () => {
    writesLeft -= 1
    if (writesLeft > 0) return
    writesLeft = Infinity
    throw new Error('injected storage failure')
  }
  const failing: DraftStore = {
    transact: (work) =>
      store.transact((tx) =>
        work({
          ...tx,
          putDraft(draft) {
            countWrite()
            tx.putDraft(draft)
          },
          recordOperation(operation) {
            countWrite()
            tx.recordOperation(operation)
          },
        }),
      ),
  }
  return {
    store: failing,
    failOnWrite(n: number) {
      writesLeft = n
    },
  }
}

/** Loses atomicity: every read and write commits by itself. */
function commitEachStepAlone(store: DraftStore): DraftStore {
  const tx: DraftTransaction = {
    findDraft: (draftId) => store.transact((inner) => inner.findDraft(draftId)),
    findOperation: (operationKey) => store.transact((inner) => inner.findOperation(operationKey)),
    putDraft: (draft) => store.transact((inner) => inner.putDraft(draft)),
    recordOperation: (operation) => store.transact((inner) => inner.recordOperation(operation)),
  }
  return { transact: (work) => work(tx) }
}
