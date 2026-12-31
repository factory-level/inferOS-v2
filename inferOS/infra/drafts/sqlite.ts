import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import {
  createDrafts,
  draft,
  saveDraftInput,
  type Drafts,
  type DraftsOptions,
  type DraftStore,
  type DraftTransaction,
} from '../../domains/drafts/adapter.ts'

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS drafts (
    draft_id TEXT PRIMARY KEY,
    revision INTEGER NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS draft_operations (
    operation_key TEXT PRIMARY KEY,
    request TEXT NOT NULL,
    revision INTEGER NOT NULL
  ) STRICT;
`

const operationRow = z.object({ request: z.string(), revision: z.int().min(1) })

/** `path` is a file, or `:memory:`. Several connections may share one file. */
export function openDraftDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path, { timeout: 5_000 })
  db.exec(SCHEMA)
  return db
}

export function createSqliteDrafts(db: DatabaseSync, options?: DraftsOptions): Drafts {
  return createDrafts(createSqliteDraftStore(db), options)
}

export function createSqliteDraftStore(db: DatabaseSync): DraftStore {
  const findDraft = db.prepare(
    'SELECT draft_id AS draftId, revision, title, body FROM drafts WHERE draft_id = ?',
  )
  const findOperation = db.prepare(
    'SELECT request, revision FROM draft_operations WHERE operation_key = ?',
  )
  const putDraft = db.prepare(
    'INSERT OR REPLACE INTO drafts (draft_id, revision, title, body) VALUES (?, ?, ?, ?)',
  )
  const recordOperation = db.prepare(
    'INSERT INTO draft_operations (operation_key, request, revision) VALUES (?, ?, ?)',
  )

  const tx: DraftTransaction = {
    findDraft: (draftId) => draft.optional().parse(findDraft.get(draftId)),
    findOperation(operationKey) {
      const row = operationRow.optional().parse(findOperation.get(operationKey))
      return row && { request: saveDraftInput.parse(JSON.parse(row.request)), revision: row.revision }
    },
    putDraft: ({ draftId, revision, title, body }) => void putDraft.run(draftId, revision, title, body),
    recordOperation: ({ request, revision }) =>
      void recordOperation.run(request.operationKey, JSON.stringify(request), revision),
  }

  return {
    transact(work) {
      // IMMEDIATE takes the write lock before the first read, so another connection cannot save
      // between our revision check and our write.
      db.exec('BEGIN IMMEDIATE')
      try {
        const result = work(tx)
        db.exec('COMMIT')
        return result
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK')
        throw error
      }
    },
  }
}
