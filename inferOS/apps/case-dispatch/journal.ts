/**
 * What the dispatcher has done: JSON values by key, in one SQLite file. The file stays locked while it
 * is open, so a second dispatcher cannot use it. The lock ends with the process, even after a crash.
 */
import { lstatSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { inTransaction } from '../../infra/sqlite/transaction.ts'

/** Marks the file as ours. */
const MARK = 0x43445031
const SQLITE_BUSY = 5
const entry = z.object({ value: z.string() }).optional()

export type Journal = NonNullable<ReturnType<typeof openJournal>>

/** Null while another dispatcher has the file open. */
export function openJournal(path: string) {
  if (lstatSync(path, { throwIfNoEntry: false })?.isFile() === false) throw new Error('the journal is not a plain file')
  const db = new DatabaseSync(path, { timeout: 0 })
  try {
    // In this mode the first transaction's lock is kept until the connection closes.
    db.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT')
    const { mark, tables } = z.object({ mark: z.int(), tables: z.int() }).parse(db.prepare(
      'SELECT application_id AS mark, (SELECT count(*) FROM sqlite_schema) AS tables FROM pragma_application_id').get())
    if (mark !== MARK) {
      if (mark !== 0 || tables > 0) throw new Error('the file is not a case dispatch journal')
      inTransaction(db, () => db.exec(`CREATE TABLE entries (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT; PRAGMA application_id = ${MARK}`))
    }
  } catch (error) {
    db.close()
    if (error instanceof Error && 'errcode' in error && error.errcode === SQLITE_BUSY) return null
    throw error
  }
  const select = db.prepare('SELECT value FROM entries WHERE key = ?')
  const upsert = db.prepare('INSERT INTO entries VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
  let claimed = false

  return {
    /** Lets one dispatch in this process use the journal at a time. Returns false if one is running. */
    claim() {
      if (claimed) return false
      claimed = true
      return true
    },
    release() { claimed = false },
    /** Throws on a stored value that does not fit, because guessing could repeat a write. */
    get<Schema extends z.ZodType>(key: string, schema: Schema): z.output<Schema> | null {
      const row = entry.parse(select.get(key))
      return row ? schema.parse(JSON.parse(row.value)) : null
    },
    /** Saves all of the entries or none. */
    put(entries: Record<string, unknown>) {
      inTransaction(db, () => { for (const [key, value] of Object.entries(entries)) upsert.run(key, JSON.stringify(value)) })
    },
    close: () => db.close(),
  }
}
