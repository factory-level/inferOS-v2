import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { allowAll, type SaveDraftInput } from '../../domains/drafts/index.ts'
import { createSqliteDrafts, openDraftDatabase } from '../../infra/drafts/sqlite.ts'

it('returns the original receipt after reopening SQLite without overwriting a later edit', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'draft-reopen-'))
  const file = join(directory, 'drafts.sqlite')
  const first: SaveDraftInput = {
    draftId: 'D-17', operationKey: 'op-42', expectedRevision: 0, title: 'Field notes', body: 'Before',
  }
  const later = { ...first, operationKey: 'op-43', expectedRevision: 1, body: 'After' }

  // No connection, editor or in-memory permission decision survives between requests.
  async function attempt(request: SaveDraftInput, permitted: boolean) {
    const db = openDraftDatabase(file)
    try {
      const drafts = createSqliteDrafts(db, { maySave: () => permitted })
      const result = await drafts.saveDraft(request)
      // Each new connection starts with zero changes. Count both draft and receipt rows.
      const changes = db.prepare('SELECT total_changes() AS count').get()?.count
      return { result, changes }
    } finally {
      db.close()
    }
  }

  try {
    // The first reply never reaches the caller. Another editor then saves an unrelated change.
    expect((await attempt(first, true)).changes).toBe(2)
    expect(await attempt(later, true)).toEqual({ result: { ok: true, revision: 2 }, changes: 2 })
    expect(await attempt(first, false)).toEqual({ result: { ok: false, error: { code: 'denied' } }, changes: 0 })
    expect(await attempt({ ...first, body: 'Changed' }, true)).toEqual({
      result: { ok: false, error: { code: 'operation_conflict' } }, changes: 0,
    })
    expect(await attempt(first, true)).toEqual({ result: { ok: true, revision: 1 }, changes: 0 })

    const db = openDraftDatabase(file)
    try {
      const drafts = createSqliteDrafts(db, { maySave: allowAll })
      expect(await drafts.loadDraft(first.draftId)).toEqual({
        draftId: first.draftId, title: later.title, body: later.body, revision: 2,
      })
      expect(db.prepare('SELECT count(*) AS count FROM draft_operations').get()?.count).toBe(2)
    } finally {
      db.close()
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
