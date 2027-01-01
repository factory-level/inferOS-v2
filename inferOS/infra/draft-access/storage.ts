import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import type { DraftsOptions, SaveDraftInput } from '../../domains/drafts/index.ts'
import type { OperationTrace } from '../../libs/decision-trace/index.ts'
import { createMemoryDrafts } from '../drafts/memory.ts'
import { createSqliteDrafts, openDraftDatabase } from '../drafts/sqlite.ts'

export type Adapter = 'memory' | 'sqlite'

interface Attempt extends DraftsOptions {
  account: string
  input: SaveDraftInput
  trace: OperationTrace
  replay: boolean
}

/** Preserve invalid keys for the service's normal validation. Even a 128-character key must fit. */
function scopedKey(account: string, key: string): string {
  if (typeof key !== 'string' || key.length < 1 || key.length > 128 || !key.isWellFormed()) return key
  return createHash('sha256').update(JSON.stringify([account, key])).digest('hex')
}

/** One registered service per disposable workspace. A permission callback belongs to one attempt. */
export function openStorage(adapter: Adapter) {
  const permission = new AsyncLocalStorage<DraftsOptions['maySave']>()
  const options = { maySave: (id: string) => permission.getStore()?.(id) === true }
  const db = adapter === 'sqlite' ? openDraftDatabase(':memory:') : undefined
  const drafts = db ? createSqliteDrafts(db, options) : createMemoryDrafts(options)

  // The public service has no list operation. Index successful saves to list IDs and require an
  // existing receipt on explicit replay. The service alone checks request equality and returns results.
  const receipts = new Map<string, string>()
  const ids = () => [...new Set(receipts.values())].toSorted()
  async function save({ account, input, trace, replay, maySave }: Attempt) {
    const operationKey = scopedKey(account, input.operationKey)
    const request = { ...input, operationKey }
    const allowed = (id: string) => maySave(id) && (!replay || receipts.get(operationKey) === id)
    const result = await permission.run(allowed, () => drafts.saveDraft(request, trace))
    if (result.ok) receipts.set(operationKey, request.draftId)
    return result
  }

  // The memory service exposes reads through loadDraft. SQLite also allows direct row comparisons.
  async function snapshot() {
    const receiptIndex = [...receipts]
    if (db) {
      return {
        receiptIndex,
        drafts: db.prepare('SELECT * FROM drafts ORDER BY draft_id').all(),
        operations: db.prepare('SELECT * FROM draft_operations ORDER BY operation_key').all(),
      }
    }
    return { receiptIndex, drafts: await Promise.all(ids().map((id) => drafts.loadDraft(id))) }
  }

  return { loadDraft: drafts.loadDraft, save, ids, snapshot, close: () => db?.close() }
}
