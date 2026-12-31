// The task record. It lives in the shared Git directory, so a restart, a discarded change or a new
// worktree does not reset it, and it is never committed.

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { clientNames } from './clients.ts'
import { CannotRun } from './errors.ts'
import { isAlive } from './process.ts'

const usage = z.object({ costUsd: z.number().optional(), tokens: z.number().optional() })

const attempt = z.object({
  client: z.enum(clientNames),
  clientVersion: z.string(),
  startedAt: z.string(),
  /** Leads the process group of the client. Kept so a restart can wait for it to end. */
  supervisorPid: z.number().int().positive().optional(),
  /** Missing while the attempt runs, or if the runner was killed during it. */
  ending: z.enum(['finished', 'client-failed', 'timed-out', 'cancelled', 'interrupted']).optional(),
  usage: usage.optional(),
  failure: z.string().optional(),
  lastMessage: z.string().optional(),
})

export const stopReasons = [
  'cancelled', 'attempts', 'time', 'cost', 'tokens', 'same-failure', 'check-unavailable',
] as const

const record = z.object({
  version: z.literal(1),
  task: z.string(),
  base: z.string(),
  worktree: z.string(),
  check: z.array(z.string()),
  limits: z.object({
    attempts: z.number().int().positive(),
    activeMs: z.number().positive(),
    sameFailure: z.number().int().positive(),
    costUsd: z.number().positive().optional(),
    tokens: z.number().positive().optional(),
  }),
  activeMs: z.number().nonnegative(),
  attempts: z.array(attempt),
  cancelled: z.boolean(),
  extendedAfter: z.number().int().nonnegative(),
  extensions: z.array(z.object({ at: z.string(), reason: z.string(), change: z.string() })),
  /** Set once the handoff for this stop has been written. */
  stopped: z.enum(stopReasons).optional(),
  /** The last check that finished: how many attempts came before it, and the end of its output. */
  lastCheck: z.object({ afterAttempt: z.number().int().nonnegative(), code: z.number().nullable(), output: z.string() }).optional(),
})

export type TaskRecord = z.infer<typeof record>
export type AttemptRecord = z.infer<typeof attempt>
export type StopReason = (typeof stopReasons)[number]

export type Ledger = {
  gitDirectory: string
  directory: string
  load: () => TaskRecord | undefined
  save: (task: TaskRecord) => void
}

/** The names tooling/task accepts. Checked here too, because the name becomes a folder. */
const TASK_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/

export function openLedger(gitDirectory: string, task: string): Ledger {
  if (!TASK_NAME.test(task)) throw new CannotRun(`"${task}" is not a task name. Use lowercase letters, digits and dashes.`)
  const directory = join(gitDirectory, 'inferos', 'agent-tasks', task)
  const file = join(directory, 'task.json')
  return {
    gitDirectory,
    directory,
    load: () => {
      const text = readIfPresent(file)
      if (text === undefined) return undefined
      try {
        return record.parse(JSON.parse(text))
      } catch (error) {
        // Starting again from zero here would reset the budget.
        throw new CannotRun(`The task record is damaged, so its budget is unknown: ${file}`, { cause: error })
      }
    },
    save: (value) => {
      mkdirSync(directory, { recursive: true })
      writeFileAtomically(file, `${JSON.stringify(value, undefined, 2)}\n`)
    },
  }
}

/** Runs `work` while no other process can use the same task. A killed owner does not block it. */
export async function withLock<T>(ledger: Ledger, work: () => T | Promise<T>): Promise<T> {
  mkdirSync(ledger.directory, { recursive: true })
  const file = join(ledger.directory, 'lock')
  if (!tryLock(file)) {
    const owner = readIfPresent(file)
    if (owner !== undefined && isAlive(Number(owner))) throw new CannotRun(`Process ${owner} is already running this task.`)
    if (owner !== undefined) removeStaleLock(file, owner)
    if (!tryLock(file)) throw new CannotRun('Another process has just started this task.')
  }
  try {
    return await work()
  } finally {
    rmSync(file, { force: true })
  }
}

function tryLock(file: string): boolean {
  try {
    writeFileSync(file, String(process.pid), { flag: 'wx' })
    return true
  } catch (error) {
    if (hasCode(error, 'EEXIST')) return false
    throw error
  }
}

/** Two processes can find the same stale lock. Moving it first shows whether it is still that one. */
function removeStaleLock(file: string, owner: string): void {
  const moved = `${file}.${process.pid}`
  try {
    renameSync(file, moved)
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return
    throw error
  }
  if (readFileSync(moved, 'utf8') === owner) rmSync(moved)
  else renameSync(moved, file)
}

function writeFileAtomically(file: string, text: string): void {
  const temporary = `${file}.${process.pid}.tmp`
  writeFileSync(temporary, text, { mode: 0o600 })
  renameSync(temporary, file)
}

function readIfPresent(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8')
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return undefined
    throw error
  }
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code
}
