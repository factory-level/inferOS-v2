import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

const processId = z.strictObject({ pid: z.int().positive(), startTime: z.string() })

export const outcome = z.enum(['stopped', 'cancelled', 'timed_out', 'resource_failure', 'setup_failed', 'interrupted'])
export type Outcome = z.infer<typeof outcome>

const record = z.strictObject({
  attemptId: z.uuid(),
  /** Names the task, its branch and its worktree. */
  task: z.string().regex(/^trial-[0-9a-f]{8}$/),
  owner: z.string(),
  commit: z.string(),
  /** `held`: cleaning up was refused or failed, so what is left was not touched. */
  status: z.enum(['starting', 'ready', 'stopping', 'held', 'closed']),
  /** The process in charge, and where its number applies. */
  manager: processId, bootId: z.string(), pidNamespace: z.string(),
  /** Whether a ready attempt goes on after its manager ends. */
  outlivesManager: z.boolean(),
  /** The launcher state that knows its Workshop. */
  registryFolder: z.string(),
  /** False until the task name was seen to be free. Before that, a task with this name is someone else's. */
  ownsTask: z.boolean(),
  worktree: z.string().nullable(),
  privateFolder: z.string(),
  /** Device and inode, to tell the folder from a later one at the same path. */
  privateFolderId: z.string(),
  /** The setup command that is running now. */
  command: processId.nullable(),
  runId: z.uuid().nullable(),
  /** Empty when no untracked route temporary files were present after startup. */
  routerScratch: z.string().optional(),
  outcome: outcome.nullable(),
  reason: z.string().nullable(),
  heldBecause: z.string().nullable(),
  /** The branch that holds the attempt's source edits, if it made any. */
  keptBranch: z.string().nullable(),
  logs: z.array(z.strictObject({ name: z.string(), bytes: z.int(), sha256: z.string() })),
  startedAt: z.iso.datetime(), readyAt: z.iso.datetime().nullable(), endedAt: z.iso.datetime().nullable(),
})
export type AttemptRecord = z.infer<typeof record>
const rows = z.array(z.object({ record: z.string().transform((text): unknown => JSON.parse(text)).pipe(record) })
  .transform((row) => row.record))

const RETENTION_MS = 14 * 86_400_000
const FILE = 'trials.sqlite'

/** A refusal, or a failure after which nothing was left behind unless `status` is `held`. */
export class TrialError extends Error {
  readonly code: Outcome | 'refused' | 'held'
  constructor(code: TrialError['code'], message: string, options?: ErrorOptions) {
    super(message, options)
    this.code = code
  }
}

export type Ledger = ReturnType<typeof openLedger>

/** The book of attempts for one repository. It is the only proof that a worktree or folder may be removed. */
export function openLedger(folder: string, repository: string) {
  if (existsSync(folder) && !existsSync(join(folder, FILE)) && readdirSync(folder).length > 0) {
    throw new TrialError('refused', `${folder} holds other files. Name an empty or new folder`)
  }
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(folder, FILE), { timeout: 10_000 })
  db.exec(`
    CREATE TABLE IF NOT EXISTS repository (only INTEGER PRIMARY KEY CHECK (only = 1), path TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS attempts (attempt_id TEXT PRIMARY KEY, record TEXT NOT NULL) STRICT;
  `)
  db.prepare('INSERT OR IGNORE INTO repository VALUES (1, ?)').run(repository)
  const { path } = z.object({ path: z.string() }).parse(db.prepare('SELECT path FROM repository').get())
  if (path !== repository) {
    db.close()
    throw new TrialError('refused', `${folder} belongs to another repository, ${path}`)
  }

  const list = (): AttemptRecord[] => rows.parse(db.prepare('SELECT record FROM attempts ORDER BY rowid').all())
  for (const { attemptId, endedAt } of list()) {
    if (endedAt !== null && Date.parse(endedAt) < Date.now() - RETENTION_MS) db.prepare('DELETE FROM attempts WHERE attempt_id = ?').run(attemptId)
  }

  return {
    list,
    find: (attemptId: string) => list().find((attempt) => attempt.attemptId === attemptId),
    add(added: AttemptRecord): AttemptRecord {
      db.prepare('INSERT INTO attempts VALUES (?, ?)').run(added.attemptId, JSON.stringify(record.parse(added)))
      return added
    },
    /** Refuses if anyone changed the attempt since `from` was read, so two cleanups never both go ahead. */
    update(from: AttemptRecord, change: Partial<AttemptRecord>): AttemptRecord {
      const next = record.parse({ ...from, ...change })
      const { changes } = db.prepare('UPDATE attempts SET record = ? WHERE attempt_id = ? AND record = ?')
        .run(JSON.stringify(next), from.attemptId, JSON.stringify(from))
      if (changes !== 1) throw new TrialError('refused', `another command is working on attempt ${from.attemptId}`)
      return next
    },
    [Symbol.dispose]: () => db.close(),
  }
}
