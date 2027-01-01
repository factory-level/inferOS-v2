import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { inTransaction } from '../../infra/sqlite/transaction.ts'
import { LaunchError } from './worktree.ts'

const processId = z.object({ pid: z.int().positive(), startTime: z.string() })
const port = z.int().min(1).max(65535)

const runRecord = z.object({
  runId: z.uuid(),
  worktreeId: z.string(),
  worktree: z.string(),
  candidateCommit: z.string(),
  clean: z.boolean(),
  owner: z.string(),
  mode: z.enum(['built', 'hot']),
  /** `workshop` is what a browser opens. `backend` answers `/api`. In built mode they are the same. */
  ports: z.object({ workshop: port, backend: port }),
  startedAt: z.string(),
  readyAt: z.string().nullable(),
  bootId: z.string(),
  pidNamespace: z.string(),
  /** The `start` command, which holds the reservation until it has started a server. */
  launcher: processId,
  /** The session leaders it started. */
  servers: z.array(processId),
})
export type RunRecord = z.infer<typeof runRecord>

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS runs (worktree_id TEXT PRIMARY KEY, run_id TEXT NOT NULL UNIQUE, record TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS ports (port INTEGER PRIMARY KEY, run_id TEXT NOT NULL) STRICT;
`

/** One per user and shared by every worktree, because ports are shared too. */
export function stateFolder(): string {
  const folder = process.env['INFEROS_WORKSHOP_STATE']
    ?? join(process.env['XDG_STATE_HOME'] ?? join(homedir(), '.local/state'), 'inferos/workshop-launch')
  if (!isAbsolute(folder)) throw new LaunchError('INFEROS_WORKSHOP_STATE must be an absolute path')
  return folder
}

export type Registry = ReturnType<typeof openRegistry>

/** SQLite's own lock decides between simultaneous commands, and the system drops it if one is killed. */
export function openRegistry(folder = stateFolder()) {
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(folder, 'runs.sqlite'), { timeout: 10_000 })
  db.exec(SCHEMA)

  const parse = (row: unknown): RunRecord => runRecord.parse(JSON.parse(z.object({ record: z.string() }).parse(row).record))
  const find = (worktreeId: string) => {
    const row = db.prepare('SELECT record FROM runs WHERE worktree_id = ?').get(worktreeId)
    return row === undefined ? undefined : parse(row)
  }
  const list = () => db.prepare('SELECT record FROM runs ORDER BY worktree_id').all().map(parse)
  const erase = (runId: string) => {
    db.prepare('DELETE FROM ports WHERE run_id = ?').run(runId)
    db.prepare('DELETE FROM runs WHERE run_id = ?').run(runId)
  }

  return {
    folder,
    find,
    list,
    runFolder: (runId: string) => join(folder, 'runs', runId),
    remove: (runId: string) => inTransaction(db, () => erase(runId)),

    /**
     * Claims the worktree and its ports together, or returns the run that already has the worktree.
     * Runs for which `isOver` is true give up their claims first.
     */
    reserve(run: RunRecord, isOver: (other: RunRecord) => boolean): { existing: RunRecord } | { taken: number } | 'reserved' {
      const wanted = new Set(Object.values(run.ports))
      // Probing a process tree can take longer than the entire SQL transaction. Only probe
      // competing claims, outside the lock, and never release a record updated during a probe.
      const stale = list().filter(other =>
        (other.worktreeId === run.worktreeId || Object.values(other.ports).some(port => wanted.has(port))) &&
        isOver(other))
      return inTransaction(db, () => {
        for (const prior of stale) {
          if (JSON.stringify(find(prior.worktreeId)) === JSON.stringify(prior)) erase(prior.runId)
        }
        const existing = find(run.worktreeId)
        if (existing) return { existing }
        for (const number of wanted) {
          if (db.prepare('SELECT 1 FROM ports WHERE port = ?').get(number)) return { taken: number }
        }
        db.prepare('INSERT INTO runs VALUES (?, ?, ?)').run(run.worktreeId, run.runId, JSON.stringify(run))
        for (const number of wanted) db.prepare('INSERT INTO ports VALUES (?, ?)').run(number, run.runId)
        return 'reserved'
      })
    },

    /** False when the run was stopped meanwhile. */
    update: (run: RunRecord): boolean =>
      db.prepare('UPDATE runs SET record = ? WHERE run_id = ?').run(JSON.stringify(run), run.runId).changes === 1,

    [Symbol.dispose]: () => db.close(),
  }
}
