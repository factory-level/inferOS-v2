import { randomUUID } from 'node:crypto'
import {
  chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync,
  rmSync, writeFileSync,
} from 'node:fs'
import { join, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { inTransaction } from '../../infra/sqlite/transaction.ts'
import {
  baseline, claim, fingerprint, fingerprintTree, identifyWorktree, readTree, Refusal, requireSameClaim, runIdentity, sha256,
  writeTree, type Claim, type RunIdentity,
} from './identity.ts'
import { identifyProcess, processIdentity, processState, stopProcess, type ProcessIdentity } from './processes.ts'
import { createStore, openStore, sealStore, trialState, type TrialStore } from './store.ts'

const outcome = z.enum([
  'passed',
  /** The candidate gave a wrong result. */
  'product_defect',
  /** The host ran out of memory, disk, files or processes. Says nothing about the candidate. */
  'resource_failure',
  'timed_out', 'cancelled',
  /** The candidate's process ended by itself, with no sign of why. */
  'crashed',
  /** The manager ended before the attempt did. */
  'interrupted',
  'budget_exhausted', 'setup_failed',
])
export type Outcome = z.infer<typeof outcome>

const limits = z.strictObject({
  /** Attempts that may hold storage at once, over every run and every manager of this root. */
  maxConcurrent: z.int().min(1).max(64),
  /** Attempts that may wait for a place. */
  maxQueued: z.int().min(0).max(1_000),
})
const budget = z.strictObject({ maxAttempts: z.int().min(1).max(10_000), maxMs: z.int().min(1).max(86_400_000) })
const rootMarker = z.strictObject({ kind: z.literal('inferos-trial-root'), schemaVersion: z.literal(1), rootId: z.uuid(), limits })

export const snapshot = z.strictObject({
  schemaVersion: z.literal(1), run: runIdentity, state: trialState, fingerprint: z.string(),
})
export type Snapshot = z.infer<typeof snapshot>

/** What is kept of an attempt. It holds fingerprints, never record values, logs or folder names. */
export const evidence = z.strictObject({
  schemaVersion: z.literal(1), attempt: claim.omit({ sessionId: true }), outcome, detail: z.string().max(200).nullable(),
  /** Everything needed for a second try, with the run's own build and baseline. */
  scenarioFingerprint: z.string().nullable(), stateFingerprint: z.string().nullable(), sourceEdited: z.boolean().nullable(),
  writes: z.int().nullable(), fakeCalls: z.int().nullable(),
  logs: z.array(z.strictObject({ sha256: z.string(), bytes: z.int() })),
  endedAt: z.iso.datetime(), expiresAt: z.iso.datetime(),
})
export type Evidence = z.infer<typeof evidence>

const RETENTION_DAYS = 14
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS runs (
    run_id TEXT PRIMARY KEY, identity TEXT NOT NULL, max_attempts INTEGER NOT NULL, deadline INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS attempts (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, attempt_id TEXT NOT NULL UNIQUE,
    run_id TEXT NOT NULL REFERENCES runs, claim TEXT NOT NULL, status TEXT NOT NULL, outcome TEXT,
    scenario TEXT, manager TEXT NOT NULL, processes TEXT NOT NULL DEFAULT '[]'
  ) STRICT;
`
const json = z.string().transform((text): unknown => JSON.parse(text))
const status = z.enum(['queued', 'preparing', 'active', 'cleaning', 'held', 'closed'])
const attemptRow = z.object({
  seq: z.number(), claim: json.pipe(claim), status, outcome: outcome.nullable(), scenario: z.string().nullable(),
  manager: json.pipe(processIdentity), processes: json.pipe(z.array(processIdentity)),
})
type AttemptRow = z.infer<typeof attemptRow>
const runRow = z.object({ identity: json.pipe(runIdentity), maxAttempts: z.number(), deadline: z.number() })
const ATTEMPT = 'SELECT seq, claim, status, outcome, scenario, manager, processes FROM attempts'

/** The private folders of one attempt, for whatever starts its servers and browser. */
export function attemptPaths(folder: string) {
  return {
    store: join(folder, 'state', 'records.sqlite'),
    /** For `wrangler dev --persist-to`: Durable Objects, KV and R2. */
    wranglerState: join(folder, 'state', 'wrangler'),
    /** A private, writable copy of the pinned build. */
    source: join(folder, 'source'),
    browserProfile: join(folder, 'browser-profile'),
    home: join(folder, 'home'), tmp: join(folder, 'tmp'), logs: join(folder, 'logs'),
  }
}

/** The whole environment for an attempt's process. Nothing is inherited, so no personal setting gets in. */
export function attemptEnvironment(folder: string): Record<string, string> {
  const { home, tmp } = attemptPaths(folder)
  return { HOME: home, XDG_CONFIG_HOME: join(home, '.config'), XDG_CACHE_HOME: join(home, '.cache'), TMPDIR: tmp, CI: '1' }
}

export interface Attempt {
  claim: Claim
  folder: string
  /** When the run's time budget ends, in milliseconds since 1970. */
  deadline: number
  queuedMs: number
  setupMs: number
}

export interface StartOptions {
  signal?: AbortSignal
  /** Hashed into the evidence, to tell whether a later try had the same inputs. */
  scenario?: unknown
}

export interface TrialsOptions {
  /** Fixed when the root is created. Later managers may leave it out, but not change it. */
  limits?: z.infer<typeof limits>
  now?: () => number
  /** For tests: called before each step, to fail or stop there. */
  onStep?: (step: LifecycleStep) => void
}
export type LifecycleStep = 'queued' | 'own' | 'copy' | 'seed' | 'activate' | 'close' | 'remove'

export type Trials = ReturnType<typeof openTrials>

const RESOURCE_ERRORS = new Set(['ENOSPC', 'EDQUOT', 'ENOMEM', 'EMFILE', 'ENFILE', 'EAGAIN'])

/** What a failure during setup or execution says about the attempt. */
export function classifyFailure(error: unknown, signal?: AbortSignal): Outcome {
  if (signal?.aborted) return 'cancelled'
  if (error instanceof Refusal && error.code === 'budget_exhausted') return 'budget_exhausted'
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  // SQLITE_FULL and SQLITE_NOMEM come as numbers.
  const sqlite = error instanceof Error && 'errcode' in error ? error.errcode : undefined
  return (typeof code === 'string' && RESOURCE_ERRORS.has(code)) || sqlite === 13 || sqlite === 7
    ? 'resource_failure' : 'setup_failed'
}

/** Opens a root folder for trials, and creates it if it is missing or empty. */
export function openTrials(rootFolder: string, options: TrialsOptions = {}) {
  const { now = Date.now, onStep = () => undefined } = options
  const { root, marker } = openRoot(rootFolder, options.limits)
  const at = (...parts: string[]) => join(root, ...parts)
  const db = new DatabaseSync(at('registry.sqlite'), { timeout: 5_000 })
  db.exec(SCHEMA)
  const me = identifyProcess(process.pid)
  const mine = JSON.stringify(me)

  const folderOf = ({ attemptId }: Claim) => at('attempts', attemptId)
  const ownerNote = ({ sessionId: _, ...attempt }: Claim) => JSON.stringify({ rootId: marker.rootId, attempt })
  const rows = (where: string, ...values: (string | number)[]): AttemptRow[] =>
    z.array(attemptRow).parse(db.prepare(`${ATTEMPT} WHERE ${where} ORDER BY seq`).all(...values))
  const setStatus = (seq: number, next: z.infer<typeof status>, result: Outcome | null = null) =>
    void db.prepare('UPDATE attempts SET status = ?, outcome = coalesce(?, outcome) WHERE seq = ?').run(next, result, seq)

  function findRun(identity: RunIdentity) {
    const run = runRow.optional().parse(db.prepare(
      'SELECT identity, max_attempts AS maxAttempts, deadline FROM runs WHERE run_id = ?').get(identity.runId))
    if (run === undefined || fingerprint(run.identity) !== fingerprint(identity)) {
      throw new Refusal('mismatched_claim', 'this root has no such run')
    }
    return run
  }

  /** The active attempt that `held` belongs to. Anything else is refused. */
  function findActive(held: Claim): AttemptRow {
    const [row] = rows('attempt_id = ?', held.attemptId)
    if (row === undefined) throw new Refusal('mismatched_claim', 'this root has no such attempt')
    requireSameClaim(held, row.claim)
    if (row.status !== 'active') throw new Refusal('not_active', `the attempt is ${row.status}`)
    return row
  }

  const changeProcesses = (held: Claim, change: (processes: ProcessIdentity[]) => ProcessIdentity[]) =>
    inTransaction(db, () => {
      const { seq, processes } = findActive(held)
      db.prepare('UPDATE attempts SET processes = ? WHERE seq = ?').run(JSON.stringify(change(processes)), seq)
    })

  /** Proves that the folder is the one this root made for the attempt. */
  function requireOwnFolder(held: Claim): void {
    const folder = folderOf(held)
    const real = lstatSync(folder).isDirectory() && realpathSync(folder) === folder
    const note = join(folder, 'owner.json')
    // Setup was cut off between making the folder and signing it.
    if (real && !existsSync(note) && readdirSync(folder).length === 0) return
    if (!real || !existsSync(note) || readFileSync(note, 'utf8') !== ownerNote(held)) {
      throw new Refusal('cleanup_held', 'the folder does not carry this attempt\'s owner note')
    }
  }

  /** Empties the folder. The owner note goes last, so an interrupted removal can be finished later. */
  function emptyFolder(held: Claim): void {
    requireOwnFolder(held)
    const { store } = attemptPaths(folderOf(held))
    if (existsSync(store)) {
      try {
        sealStore(store)
      } catch (error) {
        // A damaged or unfinished database accepts no claim anyway. Anything else, such as a lock, is not safe.
        const code = error instanceof Error && 'errcode' in error ? error.errcode : undefined
        if (code !== 1 && code !== 11 && code !== 26) throw error
      }
    }
    for (const entry of readdirSync(folderOf(held))) {
      if (entry !== 'owner.json') rmSync(join(folderOf(held), entry), { recursive: true, force: true })
    }
  }

  /** Fills an admitted attempt's empty folder from the pinned inputs. */
  async function prepare(held: Claim, signal?: AbortSignal): Promise<void> {
    const folder = folderOf(held)
    const paths = attemptPaths(folder)
    const step = async (name: LifecycleStep) => {
      await sleep(0)
      onStep(name)
      signal?.throwIfAborted()
    }
    await step('own')
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    writeFileSync(join(folder, 'owner.json'), ownerNote(held), { mode: 0o600 })
    await step('copy')
    for (const path of [paths.wranglerState, paths.browserProfile, paths.home, paths.tmp, paths.logs]) {
      mkdirSync(path, { recursive: true, mode: 0o700 })
    }
    const build = readTree(at('builds', held.buildFingerprint))
    if (fingerprintTree(build) !== held.buildFingerprint) throw new Refusal('build_mismatch', 'the pinned build has changed')
    writeTree(paths.source, build)
    await step('seed')
    const pinned = baseline.parse(JSON.parse(readFileSync(at('baselines', `${held.fixtureFingerprint}.json`), 'utf8')))
    if (fingerprint(pinned) !== held.fixtureFingerprint) throw new Refusal('baseline_mismatch', 'the pinned baseline has changed')
    createStore(paths.store, held, pinned)
    await step('activate')
  }

  function writeEvidence({ claim: held, scenario }: AttemptRow, result: Outcome, detail: string | null): void {
    const { sessionId: _, ...attempt } = held
    const { store, source, logs } = attemptPaths(folderOf(held))
    const attemptOr = <T>(read: () => T): T | null => {
      try {
        return read()
      } catch {
        return null // A half-made or damaged attempt. The evidence says null, not zero.
      }
    }
    const state = attemptOr(() => withStore(store, held, (open) => open.state()))
    const file = at('evidence', `${held.attemptId}.json`)
    if (existsSync(file)) return // Written before an earlier clean-up was cut off, when there was more to see.
    const record: Evidence = {
      schemaVersion: 1, attempt, outcome: result, detail, scenarioFingerprint: scenario,
      stateFingerprint: state && fingerprint(state), writes: state && state.writes, fakeCalls: state && state.calls.length,
      sourceEdited: attemptOr(() => fingerprintTree(readTree(source)) !== held.buildFingerprint),
      logs: attemptOr(() => readTree(logs).map(({ content }) => ({ sha256: sha256(content), bytes: content.length }))) ?? [],
      endedAt: new Date(now()).toISOString(),
      expiresAt: new Date(now() + RETENTION_DAYS * 86_400_000).toISOString(),
    }
    writeFileSync(`${file}.partial`, JSON.stringify(evidence.parse(record), null, 2), { mode: 0o600 })
    renameSync(`${file}.partial`, file)
  }

  /** Stops the attempt's processes, keeps its evidence and removes its storage. Safe to repeat. */
  async function close(row: AttemptRow, result: Outcome, detail: string | null = null): Promise<void> {
    setStatus(row.seq, 'cleaning', result)
    try {
      onStep('close')
      await stopAll(row)
      const folder = folderOf(row.claim)
      if (existsSync(folder)) {
        requireOwnFolder(row.claim)
        writeEvidence(row, result, detail)
        emptyFolder(row.claim)
        onStep('remove')
        rmSync(join(folder, 'owner.json'), { force: true })
        rmdirSync(folder)
      }
    } catch (error) {
      setStatus(row.seq, 'held')
      if (error instanceof Refusal) throw error
      throw new Refusal('cleanup_held', `clean-up did not finish: ${error instanceof Error ? error.message : 'unknown'}`)
    }
    setStatus(row.seq, 'closed')
  }

  async function stopAll(row: AttemptRow): Promise<void> {
    const stopped = await Promise.all(row.processes.map((target) => stopProcess(target)))
    if (stopped.includes(false)) throw new Refusal('cleanup_held', 'could not confirm that a process has ended')
  }

  /** Runs setup. On failure, cleans up before passing the error on. */
  async function prepareOrClose(row: AttemptRow, signal?: AbortSignal): Promise<void> {
    try {
      await prepare(row.claim, signal)
      setStatus(row.seq, 'active')
    } catch (error) {
      await close(row, classifyFailure(error, signal), error instanceof Refusal ? error.code : null)
      throw error
    }
  }

  /** Waiting attempts whose manager still runs. One left behind by a dead manager does not block the rest. */
  const waiting = () => rows("status = 'queued'").filter(({ manager }) => processState(manager) !== 'gone')
  const occupied = () => rows("status IN ('preparing', 'active', 'cleaning', 'held')").length

  return {
    root,

    /** Pins a build and a baseline. The build folder is only read, here and never again. */
    createRun(request: {
      /** The root folder of a Git worktree, and the commit the build was made from. */
      worktree: string; candidateCommit: string; buildFolder: string
      owner: string; workspace: string; baseline: unknown; budget: z.infer<typeof budget>
    }): RunIdentity {
      const buildFolder = realpathSync(request.buildFolder)
      if (`${root}${sep}`.startsWith(`${buildFolder}${sep}`)) throw new Refusal('unsafe_build', 'the build folder holds the trial root')
      const files = readTree(buildFolder)
      const pinned = baseline.parse(request.baseline)
      const { maxAttempts, maxMs } = budget.parse(request.budget)
      const identity = runIdentity.parse({
        runId: randomUUID(), worktreeId: identifyWorktree(request.worktree), owner: request.owner, workspace: request.workspace,
        candidateCommit: request.candidateCommit, buildFingerprint: fingerprintTree(files), fixtureFingerprint: fingerprint(pinned),
      })
      // The transaction also keeps two managers from writing the same pinned files.
      inTransaction(db, () => {
        const build = at('builds', identity.buildFingerprint)
        if (!existsSync(build)) {
          rmSync(`${build}.partial`, { recursive: true, force: true })
          writeTree(`${build}.partial`, files)
          renameSync(`${build}.partial`, build)
        }
        const fixture = at('baselines', `${identity.fixtureFingerprint}.json`)
        if (!existsSync(fixture)) {
          writeFileSync(`${fixture}.partial`, JSON.stringify(pinned, null, 2), { mode: 0o600 })
          chmodSync(`${fixture}.partial`, 0o400)
          renameSync(`${fixture}.partial`, fixture)
        }
        db.prepare('INSERT INTO runs (run_id, identity, max_attempts, deadline) VALUES (?, ?, ?, ?)')
          .run(identity.runId, JSON.stringify(identity), maxAttempts, now() + maxMs)
      })
      return identity
    },

    /** Waits for a place, then makes a fresh attempt. Refuses at once if the queue or the budget is full. */
    async start(identity: RunIdentity, { signal, scenario }: StartOptions = {}): Promise<Attempt> {
      signal?.throwIfAborted()
      const asked = performance.now()
      const held: Claim = { ...identity, attemptId: randomUUID(), sessionId: randomUUID() }
      const { deadline } = inTransaction(db, () => {
        const run = findRun(identity)
        if (now() >= run.deadline) throw new Refusal('budget_exhausted', 'the run is out of time')
        if (rows('run_id = ?', identity.runId).length >= run.maxAttempts) {
          throw new Refusal('budget_exhausted', `the run has used its ${run.maxAttempts} attempts`)
        }
        const free = Math.max(0, marker.limits.maxConcurrent - occupied())
        if (waiting().length >= free + marker.limits.maxQueued) throw new Refusal('queue_full', 'try again when an attempt has ended')
        db.prepare("INSERT INTO attempts (attempt_id, run_id, claim, status, scenario, manager) VALUES (?, ?, ?, 'queued', ?, ?)")
          .run(held.attemptId, identity.runId, JSON.stringify(held), scenario === undefined ? null : fingerprint(scenario), mine)
        return run
      })
      const [queued] = rows('attempt_id = ?', held.attemptId)
      if (queued === undefined) throw new Error('the attempt was just recorded')
      const admit = () => inTransaction(db, () => {
        if (waiting()[0]?.seq !== queued.seq || occupied() >= marker.limits.maxConcurrent) return false
        setStatus(queued.seq, 'preparing')
        return true
      })
      try {
        onStep('queued')
        while (!admit()) {
          if (now() >= deadline) throw new Refusal('budget_exhausted', 'the run ran out of time in the queue')
          await sleep(20, undefined, signal && { signal })
        }
      } catch (error) {
        setStatus(queued.seq, 'closed', classifyFailure(error, signal)) // It never had any storage.
        throw error
      }
      const admitted = performance.now()
      await prepareOrClose(queued, signal)
      return {
        claim: held, folder: folderOf(held), deadline,
        queuedMs: Math.round(admitted - asked), setupMs: Math.round(performance.now() - admitted),
      }
    },

    /** Opens the attempt's data. Close it when done. */
    open(held: Claim): TrialStore {
      findActive(held)
      return openStore(attemptPaths(folderOf(held)).store, held)
    },

    /** Puts a process under this attempt, to be stopped with it. Call it right after starting one. */
    recordProcess(held: Claim, pid: number): void {
      const identity = identifyProcess(pid)
      changeProcesses(held, (processes) => [...processes, identity])
    },

    /** Stops the attempt's processes and keeps its data, as before a restart. */
    async stopProcesses(held: Claim): Promise<void> {
      const row = findActive(held)
      await stopAll(row)
      changeProcesses(held, (processes) => processes.filter((target) => processState(target) !== 'gone'))
    },

    /** Back to the baseline, with empty folders and a new session. Every older claim stops working. */
    async reset(held: Claim): Promise<Claim> {
      const next: Claim = { ...held, sessionId: randomUUID() }
      const row = inTransaction(db, () => {
        const found = findActive(held)
        db.prepare("UPDATE attempts SET claim = ?, status = 'preparing', manager = ? WHERE seq = ?")
          .run(JSON.stringify(next), mine, found.seq)
        return { ...found, claim: next }
      })
      try {
        await stopAll(row)
        emptyFolder(next)
      } catch (error) {
        await close(row, 'setup_failed')
        throw error
      }
      db.prepare("UPDATE attempts SET processes = '[]' WHERE seq = ?").run(row.seq)
      await prepareOrClose(row)
      return next
    },

    snapshot(held: Claim): Snapshot {
      const state = withStore(attemptPaths(folderOf(findActive(held).claim)).store, held, (store) => store.state())
      const { attemptId: _attempt, sessionId: _session, ...run } = held
      return { schemaVersion: 1, run, state, fingerprint: fingerprint({ run, state }) }
    },

    /** Accepts only an unaltered snapshot from an attempt of this same run. */
    restore(held: Claim, saved: unknown): void {
      const row = findActive(held)
      const parsed = snapshot.safeParse(saved)
      if (!parsed.success) throw new Refusal('incompatible_snapshot', 'unknown version or shape')
      const { run, state } = parsed.data
      if (fingerprint({ run, state }) !== parsed.data.fingerprint) throw new Refusal('incompatible_snapshot', 'its content was changed')
      const differing = runIdentity.keyof().options.filter((key) => run[key] !== held[key])
      if (differing.length > 0) throw new Refusal('incompatible_snapshot', `differs in ${differing.join(', ')}`)
      withStore(attemptPaths(folderOf(row.claim)).store, held, (store) => store.replace(state))
    },

    /** Ends the attempt: its processes, then its storage. Returns what is kept. */
    async finish(held: Claim, result: Outcome, detail: string | null = null): Promise<Evidence> {
      const row = inTransaction(db, () => {
        const found = findActive(held)
        setStatus(found.seq, 'cleaning', result)
        return found
      })
      await close(row, result, detail)
      return evidence.parse(JSON.parse(readFileSync(at('evidence', `${held.attemptId}.json`), 'utf8')))
    },

    /**
     * Cleans up after managers that are gone, for one owner and worktree only. Attempts of a running
     * manager are left alone, and so are those whose manager cannot be seen from here.
     */
    async recover({ owner, worktreeId }: Pick<RunIdentity, 'owner' | 'worktreeId'>) {
      const report = { reclaimed: new Array<string>(), held: new Array<string>(), live: 0, unverifiable: 0, otherOwners: 0 }
      for (const { seq } of rows("status <> 'closed'")) {
        const taken = inTransaction(db, () => {
          const [row] = rows("seq = ? AND status <> 'closed'", seq)
          if (row === undefined) return undefined
          if (row.claim.owner !== owner || row.claim.worktreeId !== worktreeId) {
            report.otherOwners += 1
            return undefined
          }
          const state = processState(row.manager)
          const retry = row.status === 'held' && JSON.stringify(row.manager) === mine
          if (state !== 'gone' && !retry) {
            report[state === 'running' ? 'live' : 'unverifiable'] += 1
            return undefined
          }
          // Taking over in the same transaction keeps two recoveries off one attempt.
          db.prepare("UPDATE attempts SET manager = ?, status = 'cleaning' WHERE seq = ?").run(mine, seq)
          return row
        })
        if (taken === undefined) continue
        try {
          await close(taken, taken.outcome ?? 'interrupted')
          report.reclaimed.push(taken.claim.attemptId)
        } catch {
          report.held.push(taken.claim.attemptId)
        }
      }
      return report
    },

    /** Counts by status, and the number of attempt folders on disk. */
    status() {
      const all = rows('1')
      return {
        queued: waiting().length, occupied: occupied(),
        closed: all.filter((row) => row.status === 'closed').length,
        outcomes: all.map((row) => row.outcome),
        folders: readdirSync(at('attempts')).length,
        runningProcesses: all.flatMap(({ processes }) => processes).filter((target) => processState(target) !== 'gone').length,
      }
    },

    /** Removes evidence past its expiry date. Returns how many records went. */
    pruneEvidence(): number {
      const expired = readdirSync(at('evidence')).filter((file) => file.endsWith('.json')).filter((file) =>
        Date.parse(evidence.parse(JSON.parse(readFileSync(at('evidence', file), 'utf8'))).expiresAt) <= now())
      for (const file of expired) rmSync(at('evidence', file))
      return expired.length
    },

    /** Stops using the root. Attempts that are still open stay, for `recover` once this process has ended. */
    shutdown: () => db.close(),

    /** Ends every attempt this process manages, then shuts down. Rejects if one could not be cleaned up. */
    async dispose(): Promise<void> {
      try {
        const own = rows("status NOT IN ('closed', 'queued')").filter(({ manager }) => JSON.stringify(manager) === mine)
        for (const row of own) await close(row, row.outcome ?? 'cancelled')
      } finally {
        db.close()
      }
    },
  }
}

function withStore<T>(file: string, held: Claim, work: (store: TrialStore) => T): T {
  const store = openStore(file, held)
  try {
    return work(store)
  } finally {
    store.close()
  }
}

function openRoot(folder: string, wanted: z.infer<typeof limits> | undefined) {
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const root = realpathSync(folder)
  const file = join(root, 'trial-root.json')
  if (!existsSync(file)) {
    // Anything but another manager's unfinished marker means that the folder is someone else's.
    if (readdirSync(root).some((entry) => !entry.startsWith('.trial-root-'))) {
      throw new Refusal('not_a_trial_root', 'the folder is not empty and has no trial marker')
    }
    const own = join(root, `.trial-root-${randomUUID()}`)
    const marker = { kind: 'inferos-trial-root', schemaVersion: 1, rootId: randomUUID(), limits: limits.parse(wanted ?? { maxConcurrent: 2, maxQueued: 8 }) }
    writeFileSync(own, JSON.stringify(marker), { mode: 0o600 })
    try {
      linkSync(own, file)
    } catch (error) {
      if (!existsSync(file)) throw error
    }
    rmSync(own)
  }
  const marker = rootMarker.parse(JSON.parse(readFileSync(file, 'utf8')))
  if (wanted !== undefined && fingerprint(wanted) !== fingerprint(marker.limits)) {
    throw new Refusal('limits_mismatch', 'the root was created with other limits')
  }
  for (const name of ['attempts', 'builds', 'baselines', 'evidence']) mkdirSync(join(root, name), { recursive: true, mode: 0o700 })
  return { root, marker }
}
