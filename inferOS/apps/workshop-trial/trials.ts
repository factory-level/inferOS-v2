import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { z } from 'zod'
import { attemptPaths } from '../trial-state/trials.ts'
import { runStatus, stopRun } from '../workshop-launch/launcher.ts'
import { identify, isRunning, processScope, terminate } from '../workshop-launch/processes.ts'
import type { Registry } from '../workshop-launch/registry.ts'
import { worktreeIdOf, worktreeRoot } from '../workshop-launch/worktree.ts'
import { developerEnvironment, GRACE_MS, run, workshopEnvironment, type Command } from './commands.ts'
import { openLedger, TrialError, type AttemptRecord, type Outcome } from './ledger.ts'
import { routerScratch } from './scratch.ts'

export { TrialError, type AttemptRecord }

const TASK_CLI = join(import.meta.dirname, '../../tooling/task/task.ts')
const LAUNCH_CLI = join(import.meta.dirname, '../workshop-launch/cli.ts')
const PERSONAL_FILES = ['.dev.vars', '.env']

/** What touches the host. Tests replace these, so they need no checkout, install or server. */
export type Hooks = { run: typeof run; runStatus: typeof runStatus; stopRun: typeof stopRun }

export type WorkshopTrialsOptions = {
  /** Any checkout of the repository. It is only read. */
  repository: string
  /** The launcher's registry. Share the default one, so that attempts and ordinary runs never want the same port. */
  registry: Registry
  /** Where the book of attempts and their downloaded packages are kept. Default: beside the launcher's state. */
  stateFolder?: string
  /** Each cleanup command gets this long. */
  teardownMs?: number
  hooks?: Partial<Hooks>
}

export type StartOptions = {
  owner: string
  /** The revision to try. Left out, it is the repository's checked-out commit, and uncommitted work is refused. */
  commit?: string
  signal?: AbortSignal
  /** For the checkout, install, build and server together. */
  timeoutMs?: number
  /** Keep a ready attempt when this process ends. Otherwise `recover` reclaims it. */
  outlivesManager?: boolean
}

/** A ready Workshop that belongs to one attempt alone. */
export type Attempt = {
  attemptId: string
  runId: string
  commit: string
  worktree: string
  url: string
  apiUrl: string
  /** Give this to the browser, and close the browser before `stop`. */
  browserProfile: string
  /** The whole environment for a client or browser of this attempt. */
  env: Record<string, string>
}

export type Recovery = { attemptId: string; result: 'reclaimed' | 'in_use' | 'held' | 'unverifiable'; reason?: string }

const launched = z.object({
  runId: z.uuid(), worktree: z.string(), candidateCommit: z.string(), clean: z.boolean(), reused: z.boolean(),
})
const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error)
const OUT_OF_RESOURCES = /\b(ENOSPC|EDQUOT|ENOMEM|EMFILE|ENFILE|EAGAIN)\b|heap out of memory/

/** Whether the attempt's process numbers mean anything here. After a restart of the computer all are gone. */
function placeOf({ bootId, pidNamespace }: AttemptRecord): 'here' | 'earlier boot' | 'elsewhere' {
  const scope = processScope()
  if (scope.bootId !== bootId) return 'earlier boot'
  return scope.pidNamespace === pidNamespace ? 'here' : 'elsewhere'
}
const isManaged = (record: AttemptRecord): boolean => placeOf(record) === 'here' && isRunning(record.manager)

const folderId = (folder: string): string | undefined => {
  const found = lstatSync(folder, { throwIfNoEntry: false })
  if (found && !found.isDirectory()) throw new Error(`${folder} is not a folder`)
  return found && `${found.dev}:${found.ino}`
}

/** Opens the attempts of one repository. Each gets its own worktree, install, build, server state and browser profile. */
export async function openWorkshopTrials({ repository, registry, teardownMs = 300_000, ...options }: WorkshopTrialsOptions) {
  const hooks: Hooks = { run, runStatus, stopRun, ...options.hooks }
  const root = worktreeRoot(repository)
  const self = identify(process.pid)
  if (!self) throw new TrialError('refused', 'cannot read /proc, so this needs Linux')
  const inCharge = { manager: self, ...processScope() }

  const developer = (name: string, argv: Command['argv'], cwd: string) =>
    ({ name, argv, cwd, env: developerEnvironment(), signal: AbortSignal.timeout(teardownMs) })
  const git = async (cwd: string, ...args: string[]) =>
    (await hooks.run(developer(`git ${args[0]}`, ['git', '--no-optional-locks', ...args], cwd))).replace(/\n$/, '')
  const commonFolder = (cwd: string) => git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir')
  const changes = (cwd: string) => git(cwd, 'status', '--porcelain', '--untracked-files=all')
  /** The commit a full ref name points at, or an empty text. */
  const tipOf = (ref: string) => git(root, 'for-each-ref', '--format=%(objectname)', ref)
  const branchOf = (task: string) => `refs/heads/${task}`
  const baseOf = (task: string) => `refs/inferos/base/${task}`

  /** Where Git has the task's branch checked out. */
  async function checkoutOf(task: string): Promise<string | undefined> {
    const entries = (await git(root, 'worktree', 'list', '--porcelain', '-z')).split('\0\0').map((entry) => entry.split('\0'))
    return entries.find((fields) => fields.includes(`branch ${branchOf(task)}`))
      ?.find((field) => field.startsWith('worktree '))?.slice('worktree '.length)
  }

  const shared = await commonFolder(root)
  const stateFolder = resolve(options.stateFolder ?? join(dirname(registry.folder), 'workshop-trials'))
  if (`${stateFolder}${sep}`.startsWith(root + sep)) throw new TrialError('refused', 'keep the state folder outside the checkout')
  const ledger = openLedger(stateFolder, shared)

  const environmentOf = ({ privateFolder }: AttemptRecord) => workshopEnvironment(privateFolder, join(stateFolder, 'packages'))

  async function start({ owner, commit, signal, timeoutMs = 1_200_000, outlivesManager = false }: StartOptions): Promise<Attempt> {
    const limit = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])])
    if (limit.aborted) throw new TrialError('cancelled', 'cancelled before anything was started')
    if (commit !== undefined && !/^[\w./][\w./-]*$/.test(commit)) throw new TrialError('refused', `"${commit}" does not name a commit`)
    const base = await git(root, 'rev-parse', '--verify', `${commit ?? 'HEAD'}^{commit}`).catch((error: unknown) => {
      throw new TrialError('refused', `${commit ?? 'HEAD'} is not a commit here`, { cause: error })
    })

    const attemptId = randomUUID()
    const task = `trial-${attemptId.slice(0, 8)}`
    // Short, because programs put sockets in it, and a socket's path may have only 107 characters.
    const privateFolder = join(realpathSync(tmpdir()), `inferos-${task}`)
    mkdirSync(privateFolder, { mode: 0o700 })
    let record = ledger.add({
      attemptId, task, owner, commit: base, status: 'starting', ...inCharge, outlivesManager,
      registryFolder: registry.folder, ownsTask: false, worktree: null, privateFolder, privateFolderId: folderId(privateFolder) ?? '', command: null,
      runId: null, outcome: null, reason: null, heldBecause: null, keptBranch: null, logs: [],
      startedAt: new Date().toISOString(), readyAt: null, endedAt: null,
    })
    const save = (change: Partial<AttemptRecord>) => { record = ledger.update(record, change) }
    const step = async (command: Omit<Command, 'signal' | 'onStart'>): Promise<string> => {
      const output = await hooks.run({ ...command, signal: limit, onStart: (id) => save({ command: id }) })
      save({ command: null })
      return output
    }

    try {
      const { home, tmp, browserProfile } = attemptPaths(privateFolder)
      for (const folder of [home, tmp, browserProfile]) mkdirSync(folder, { mode: 0o700 })

      if (await tipOf(baseOf(task)) || await tipOf(branchOf(task))) throw new Error(`task ${task} already exists`)
      save({ ownsTask: true })
      await step({
        name: 'creating the worktree', cwd: root, env: developerEnvironment(),
        // Naming a commit says that uncommitted work is not wanted. It stays where it is.
        argv: [process.execPath, TASK_CLI, 'start', task, '--base', base, ...(commit === undefined ? [] : ['--leave-dirty'])],
      })
      const worktree = await checkoutOf(task)
      if (worktree === undefined) throw new Error('Git does not list the new worktree')
      save({ worktree })
      // The launcher files its runs under the real path, so cleanup could not find one started through a link.
      if (realpathSync(worktree) !== worktree) throw new Error(`${worktree} is reached through a link`)
      const personal = PERSONAL_FILES.find((name) => existsSync(join(worktree, name)))
      if (personal) throw new Error(`the new worktree has a ${personal}, which could hold live settings`)

      const env = environmentOf(record)
      await step({ name: 'installing', argv: ['pnpm', 'install', '--frozen-lockfile'], cwd: worktree, env })
      // In its own process, because the launcher passes its caller's environment on to the server.
      const answer = launched.parse(JSON.parse(await step({
        name: 'starting the Workshop', cwd: worktree, env: { ...env, INFEROS_WORKSHOP_STATE: registry.folder },
        argv: [process.execPath, LAUNCH_CLI, 'start', '--json', '--worktree', worktree, '--owner', owner,
          '--timeout', String(Math.min(86_400, Math.ceil(timeoutMs / 1_000)))],
      })))
      save({ runId: answer.runId })
      if (answer.worktree !== worktree || answer.candidateCommit !== base || !answer.clean || answer.reused) {
        throw new Error('the launcher started something other than this clean revision')
      }
      const scratch = routerScratch(worktree, await changes(worktree))
      if (scratch === undefined) throw new Error('the build changed files outside its expected output')
      save({ status: 'ready', readyAt: new Date().toISOString(), routerScratch: scratch })
      const attempt = await use(attemptId)
      limit.throwIfAborted()
      return attempt
    } catch (error) {
      const outcome: Outcome = signal?.aborted ? 'cancelled' : limit.aborted ? 'timed_out'
        : OUT_OF_RESOURCES.test(messageOf(error)) ? 'resource_failure' : 'setup_failed'
      const failedRun = z.uuid().safeParse(messageOf(error).split(`Logs: ${registry.runFolder('')}/`).at(-1)?.slice(0, 36))
      if (failedRun.success) save({ runId: failedRun.data })
      await reclaim(record, outcome, messageOf(error))
      throw new TrialError(outcome, `${messageOf(error)}\nEverything attempt ${attemptId} had set up was removed.`, { cause: error })
    }
  }

  /** Checks that the attempt's own Workshop still answers, on its own revision. Call it before each use. */
  async function use(attemptId: string): Promise<Attempt> {
    const record = known(attemptId)
    const { worktree, runId, status, commit, privateFolder } = record
    if (status !== 'ready' || worktree === null || runId === null) throw new TrialError('refused', `attempt ${attemptId} is ${status}, not ready`)
    requireRegistry(record)
    const now = await hooks.runStatus(registry, worktree)
    if (now?.runId !== runId || now.candidateCommit !== commit || now.current !== true) {
      throw new TrialError('refused', `the worktree of ${attemptId} now has another run or revision`)
    }
    if (now.health !== 'healthy') throw new TrialError('refused', `the Workshop of ${attemptId} is ${now.health}: ${now.reason}`)
    if (routerScratch(worktree, await changes(worktree)) !== (record.routerScratch ?? '')) {
      throw new TrialError('refused', 'the files of the running attempt have changed')
    }
    return {
      attemptId, runId, commit, worktree, url: now.url, apiUrl: now.apiUrl,
      browserProfile: attemptPaths(privateFolder).browserProfile, env: { ...environmentOf(record), CFOS_API_URL: now.apiUrl },
    }
  }

  function known(attemptId: string): AttemptRecord {
    const record = ledger.find(attemptId)
    if (!record) throw new TrialError('refused', `there is no attempt ${attemptId}`)
    return record
  }

  function requireRegistry({ registryFolder }: AttemptRecord): void {
    if (registryFolder !== registry.folder) throw new TrialError('refused', `this attempt's Workshop is recorded in ${registryFolder}`)
  }

  /** Stops the attempt and removes what it had. Its source edits are kept on a branch. */
  async function stop(attemptId: string): Promise<AttemptRecord> {
    const record = known(attemptId)
    if (record.status === 'closed') return record
    if (placeOf(record) === 'elsewhere') throw new TrialError('refused', 'this attempt was started in another container or sandbox. Stop it there')
    if ((record.status === 'starting' || record.status === 'stopping') && isManaged(record)) {
      throw new TrialError('refused', `process ${record.manager.pid} is still ${record.status} this attempt. Interrupt that process instead`)
    }
    return reclaim(record, 'stopped', null)
  }

  /** Cleans up after managers that are gone, and tries held attempts again. Leaves everything in use alone. */
  async function recover(): Promise<Recovery[]> {
    const results: Recovery[] = []
    for (const record of ledger.list()) {
      const { attemptId, status } = record
      if (status === 'closed') continue
      const place = placeOf(record)
      const isInUse = status !== 'held' && (isManaged(record) || (status === 'ready' && record.outlivesManager && place === 'here'))
      if (place === 'elsewhere' || isInUse) {
        results.push({ attemptId, result: isInUse ? 'in_use' : 'unverifiable' })
        continue
      }
      try {
        await reclaim(record, 'interrupted', 'its manager ended first')
        results.push({ attemptId, result: 'reclaimed' })
      } catch (error) {
        results.push({ attemptId, result: 'held', reason: messageOf(error) })
      }
    }
    return results
  }

  /** Ends processes first, then removes files. Stops at the first thing that is not certainly the attempt's own. */
  async function reclaim(from: AttemptRecord, outcome: Outcome, reason: string | null): Promise<AttemptRecord> {
    requireRegistry(from)
    const command = placeOf(from) === 'here' ? from.command : null
    let record = ledger.update(from, {
      status: 'stopping', ...inCharge, command,
      outcome: from.outcome ?? outcome, reason: from.reason ?? reason, heldBecause: null,
    })
    // A crash can come between creating the worktree and writing down where it is.
    const locate = async () => {
      const worktree = record.worktree ?? (record.ownsTask ? await checkoutOf(record.task) : undefined)
      const workshop = worktree === undefined ? undefined : registry.find(worktreeIdOf(worktree))
      return { worktree, workshop: workshop?.worktree === worktree ? workshop : undefined }
    }
    try {
      if (command) {
        // An interrupted launcher drops its run but keeps the logs, so note whose they are first.
        const { workshop } = await locate()
        if (workshop && record.runId === null) record = ledger.update(record, { runId: workshop.runId })
        const left = await terminate({ roots: [command], worktree: record.worktree ?? root, graceful: false, graceMs: GRACE_MS })
        if (left.length > 0) throw new Error(`still running: ${left.map(({ pid }) => pid).join(', ')}`)
        record = ledger.update(record, { command: null })
      }
      const { worktree, workshop } = await locate()
      if (worktree !== undefined && workshop) {
        if (record.runId !== null && record.runId !== workshop.runId) throw new Error(`its worktree now has another run, ${workshop.runId}`)
        const logs = describeLogs(registry.runFolder(workshop.runId))
        record = ledger.update(record, { worktree, runId: workshop.runId, logs })
        await hooks.stopRun(registry, { path: worktree, runId: workshop.runId })
      } else if (record.runId !== null && record.logs.length === 0) {
        record = ledger.update(record, { logs: describeLogs(registry.runFolder(record.runId)) })
      }
      if (record.ownsTask) record = ledger.update(record, { keptBranch: await removeTask(record, worktree) })
      removePrivateFolder(record)
      return ledger.update(record, { status: 'closed', endedAt: new Date().toISOString() })
    } catch (error) {
      const because = messageOf(error)
      ledger.update(record, { status: 'held', heldBecause: because })
      throw new TrialError('held', [
        `Attempt ${record.attemptId} was not fully removed: ${because}`, ...(record.reason ? [`It ended because: ${record.reason}`] : []),
      ].join('\n'), { cause: error })
    }
  }

  /** Lets the task tool remove the worktree, if it is still the one this attempt made. Returns the branch if it was kept. */
  async function removeTask({ task, commit, readyAt, routerScratch: original }: AttemptRecord, worktree: string | undefined): Promise<string | null> {
    const base = await tipOf(baseOf(task))
    const listed = await checkoutOf(task)
    if (listed !== worktree && (listed !== undefined || (worktree !== undefined && existsSync(worktree)))) {
      throw new Error(`${worktree} is no longer the checkout of branch ${task}`)
    }
    const tip = await tipOf(branchOf(task))
    if (base === '') {
      if (listed !== undefined) throw new Error(`the record of task ${task} is gone, but its worktree is not`)
      return tip === '' ? null : task
    }
    if (base !== commit) throw new Error(`task ${task} starts from another commit`)

    let isEdited = tip !== '' && tip !== base
    if (listed !== undefined && existsSync(listed)) {
      if (await git(listed, 'rev-parse', '--show-toplevel') !== listed || await commonFolder(listed) !== shared) {
        throw new Error(`${listed} is not a worktree of this repository`)
      }
      const diff = await changes(listed)
      const scratch = routerScratch(listed, diff)
      // The build's own scratch files are no edit. An attempt that never got ready has no record of them, so
      // there their name and header decide. Beside an edit they are saved with it: nothing is deleted unseen.
      const isOnlyScratch = scratch !== undefined && (readyAt === null || scratch === original)
      isEdited ||= diff !== '' && !isOnlyScratch
    }
    await hooks.run(developer('removing the worktree', [process.execPath, TASK_CLI, 'abandon', task, ...(isEdited ? [] : ['--discard'])], root))
    if (await checkoutOf(task) !== undefined || (worktree !== undefined && existsSync(worktree))) throw new Error(`${worktree} is still there`)
    return isEdited ? task : null
  }

  return {
    start, use, stop, recover,
    /** Every attempt, oldest first. Closed ones stay for 14 days. */
    list: ledger.list,
    [Symbol.dispose]: () => ledger[Symbol.dispose](),
  }
}

/** The launcher deletes its logs on `stop`, so their hashes are taken first. */
function describeLogs(folder: string): AttemptRecord['logs'] {
  if (!existsSync(folder)) return []
  return readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith('.log')).map(({ name }) => {
    const content = readFileSync(join(folder, name))
    return { name, bytes: content.length, sha256: createHash('sha256').update(content).digest('hex') }
  })
}

/** Removes only the folder that was recorded, never one that took its place. Links inside it are not followed. */
function removePrivateFolder({ privateFolder, privateFolderId }: AttemptRecord): void {
  const found = folderId(privateFolder)
  if (found === undefined) return
  if (found !== privateFolderId) throw new Error(`${privateFolder} was replaced by another folder`)
  rmSync(privateFolder, { recursive: true, maxRetries: 3 })
}
