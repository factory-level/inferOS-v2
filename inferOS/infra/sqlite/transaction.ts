import type { DatabaseSync } from 'node:sqlite'

/**
 * Runs `work` in one transaction: either everything it writes is saved, or nothing is.
 *
 * IMMEDIATE takes the write lock before the first read, so another connection cannot write between
 * a check and the write that depends on it.
 */
export function inTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}
