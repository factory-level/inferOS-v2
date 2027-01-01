import { existsSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { decisionEvent } from '../../libs/decision-trace/index.ts'
import type { SaveOutcome } from './feature-map.ts'

const storedDraft = z.object({ revision: z.int(), title: z.string(), body: z.string() })
const total = z.object({ total: z.int() })

export interface Observer {
  read(draftId: string): { draft: z.infer<typeof storedDraft> | undefined; writes: number; receipts: number }
  close(): void
}

/**
 * Watches the database over its own connection. SQLite counts the writes with triggers, so the count does
 * not depend on anything the page or the server reports. It must not import the app's storage code.
 */
export function observe(database: string): Observer {
  const db = new DatabaseSync(database, { timeout: 5_000 })
  db.exec(`
    CREATE TABLE observed_writes (id INTEGER PRIMARY KEY) STRICT;
    CREATE TRIGGER observe_insert AFTER INSERT ON drafts BEGIN INSERT INTO observed_writes VALUES (NULL); END;
    CREATE TRIGGER observe_update AFTER UPDATE ON drafts BEGIN INSERT INTO observed_writes VALUES (NULL); END;
    CREATE TRIGGER observe_delete AFTER DELETE ON drafts BEGIN INSERT INTO observed_writes VALUES (NULL); END;
  `)
  const draft = db.prepare('SELECT revision, title, body FROM drafts WHERE draft_id = ?')
  const writes = db.prepare('SELECT count(*) AS total FROM observed_writes')
  const receipts = db.prepare('SELECT count(*) AS total FROM draft_operations')
  return {
    read: (draftId) => ({
      draft: storedDraft.optional().parse(draft.get(draftId)),
      writes: total.parse(writes.get()).total,
      receipts: total.parse(receipts.get()).total,
    }),
    close: () => db.close(),
  }
}

/** How each save ended, from the trace file. The IDs stay here. */
export function readOutcomes(trace: string): SaveOutcome[] {
  if (!existsSync(trace)) return []
  const ends = readFileSync(trace, 'utf8').split('\n').filter(Boolean)
    .map((line) => decisionEvent.parse(JSON.parse(line)))
    .filter(({ event, operation }) => event === 'operation.outcome' && operation === 'draft.save')
  return ends.map(({ reason, counters, retryOf }, index) => ({
    reason, effects: counters.effects, linked: retryOf !== null && retryOf === ends[index - 1]?.correlationId,
  }))
}
