/** Receipts in one append-only SQLite file, so a restart or a discarded worktree keeps the budget. */
import { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { inTransaction } from '../../infra/sqlite/transaction.ts'
import { isSameCase, refuse } from './judge.ts'
import { receipt, type Receipt } from './records.ts'

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS records (
    sequence INTEGER PRIMARY KEY, case_id TEXT NOT NULL, kind TEXT NOT NULL, run_id TEXT NOT NULL, body TEXT NOT NULL,
    UNIQUE (case_id, kind, run_id)
  ) STRICT;
  CREATE TRIGGER IF NOT EXISTS records_keep BEFORE DELETE ON records BEGIN SELECT RAISE(ABORT, 'append only'); END;
  CREATE TRIGGER IF NOT EXISTS records_fixed BEFORE UPDATE ON records BEGIN SELECT RAISE(ABORT, 'append only'); END;
`
const rows = z.array(z.object({ body: z.string() }))

export type Appended = { status: 'recorded' } | { status: 'duplicate' } | { status: 'refused'; reason: string }

/** With `readOnly`, a missing file is an error and never a new, empty budget. */
export function openLedger(path: string, { readOnly = false } = {}) {
  const db = new DatabaseSync(path, { readOnly, timeout: 5_000 })
  if (!readOnly) db.exec(SCHEMA)
  const load = (where: string, value: string): Receipt[] =>
    rows.parse(db.prepare(`SELECT body FROM records WHERE ${where} = ? ORDER BY sequence`).all(value))
      .map(({ body }) => receipt.parse(JSON.parse(body)))

  return {
    read: (caseId: string) => load('case_id', caseId),
    /** Throws on a malformed record. A well-formed record that does not fit is refused and not stored. */
    append: (value: unknown, now: Date): Appended => {
      const record = receipt.parse(value)
      return inTransaction(db, (): Appended => {
        const records = load('case_id', record.caseId)
        const earlier = records.find((known) => known.kind === record.kind && known.runId === record.runId)
        if (earlier) {
          return isDeepStrictEqual(earlier, record) ? { status: 'duplicate' } : { status: 'refused', reason: 'conflicting-redelivery' }
        }
        const reason = record.kind === 'case' ? refuseCase(record, load('kind', 'case'), now)
          : records.length === 0 ? 'unknown-case' : refuse(records, record, now)
        if (reason !== undefined) return { status: 'refused', reason }
        db.prepare('INSERT INTO records (case_id, kind, run_id, body) VALUES (?, ?, ?, ?)')
          .run(record.caseId, record.kind, record.runId, JSON.stringify(record))
        return { status: 'recorded' }
      })
    },
    close: () => db.close(),
  }
}

function refuseCase(record: Extract<Receipt, { kind: 'case' }>, cases: readonly Receipt[], now: Date): string | undefined {
  if (Date.parse(record.confirmedAt) > now.getTime()) return 'future-time'
  return cases.some((known) => known.kind === 'case' && isSameCase(known, record)) ? 'known-case' : undefined
}
