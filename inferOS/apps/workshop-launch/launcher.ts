import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { serverCommands } from './commands.ts'
import { DEFAULT_SERVER_PORTS, isFree, originOf, PORT_RANGE } from './ports.ts'
import { workshopProblem } from './probe.ts'
import { identify, isRunning, listenerProblem, ownedProcesses, processScope, terminate, type ProcessId } from './processes.ts'
import type { Registry, RunRecord } from './registry.ts'
import { LaunchError, lockfileHash, revisionOf, worktreeIdOf, worktreeRoot } from './worktree.ts'

/**
 * - `starting`: its processes run, but it has not passed the readiness checks yet.
 * - `unhealthy`: it was ready once and now fails them.
 * - `exited`: none of its processes are left.
 * - `unknown`: it was started in another container or sandbox, whose processes cannot be seen from here.
 */
export type Health = 'starting' | 'healthy' | 'unhealthy' | 'exited' | 'unknown'

/** What every command reports. */
export type RunView = {
  runId: string
  worktreeId: string
  worktree: string
  candidateCommit: string
  clean: boolean
  /** Whether the worktree still has `candidateCommit` checked out. Null when the worktree is gone. */
  current: boolean | null
  owner: string
  mode: RunRecord['mode']
  url: string
  apiUrl: string
  health: Health
  /** Why it is not healthy. */
  reason: string | null
  ports: RunRecord['ports']
  startedAt: string
  readyAt: string | null
  logs: string
}

/**
 * Wrangler looks for a free debugging port, and takes it only after it has built every Worker. Another server
 * can take it in between, and upstream's scripts have no option to set it. The build is cached by the next try.
 */
const LOST_DEBUGGING_PORT = /Address already in use \(socket "direct:/
const SERVER_TRIES = 3

export type StartOptions = {
  path: string
  owner: string
  mode: RunRecord['mode']
  port: number | undefined
  timeoutMs: number
  cancel: AbortSignal
}

const isVisible = (run: RunRecord): boolean => run.pidNamespace === processScope().pidNamespace
const isFromEarlierBoot = (run: RunRecord): boolean => run.bootId !== processScope().bootId

/** True only when it is certain that nothing of the run is left. */
function isOver(run: RunRecord): boolean {
  if (isFromEarlierBoot(run)) return true
  return isVisible(run) && !isRunning(run.launcher) && !run.servers.some(isRunning)
    && ownedProcesses(run.servers, run.worktree).length === 0
}

/** Why the run cannot be used yet. Checks who holds the ports first, so a stranger's server never counts. */
async function readinessProblem(run: RunRecord): Promise<string | undefined> {
  const owned = ownedProcesses(run.servers, run.worktree)
  for (const port of new Set(Object.values(run.ports))) {
    const problem = listenerProblem(port, owned)
    if (problem) return problem
  }
  return workshopProblem({ url: originOf(run.ports.workshop), apiUrl: originOf(run.ports.backend) })
}

async function assess(run: RunRecord): Promise<{ health: Health; reason: string | null }> {
  if (isFromEarlierBoot(run)) return { health: 'exited', reason: 'the computer restarted' }
  if (!isVisible(run)) return { health: 'unknown', reason: 'started in another container or sandbox' }
  if (run.servers.length === 0 && isRunning(run.launcher)) return { health: 'starting', reason: 'its server has not been started yet' }
  if (ownedProcesses(run.servers, run.worktree).length === 0) return { health: 'exited', reason: 'its processes have ended' }
  const problem = await readinessProblem(run)
  if (problem) return { health: run.readyAt === null ? 'starting' : 'unhealthy', reason: problem }
  return { health: 'healthy', reason: null }
}

async function view(registry: Registry, run: RunRecord): Promise<RunView> {
  const { health, reason } = await assess(run)
  return {
    runId: run.runId, worktreeId: run.worktreeId, worktree: run.worktree,
    candidateCommit: run.candidateCommit, clean: run.clean, current: isCurrent(run), owner: run.owner, mode: run.mode,
    url: originOf(run.ports.workshop), apiUrl: originOf(run.ports.backend), health, reason, ports: run.ports,
    startedAt: run.startedAt, readyAt: run.readyAt, logs: registry.runFolder(run.runId),
  }
}

function isCurrent(run: RunRecord): boolean | null {
  try {
    return revisionOf(run.worktree).commit === run.candidateCommit
  } catch {
    return null
  }
}

/** A removed worktree can still have a run, which is then found by the path it had. */
const rootOf = (path: string): string => existsSync(path) ? worktreeRoot(path) : path

export const listRuns = (registry: Registry): Promise<RunView[]> =>
  Promise.all(registry.list().map((run) => view(registry, run)))

export async function runStatus(registry: Registry, path: string): Promise<RunView | undefined> {
  const run = registry.find(worktreeIdOf(rootOf(path)))
  return run && view(registry, run)
}

/**
 * Starts the worktree's Workshop and returns once it is ready. If it already has one, waits for that one
 * instead. On any failure, whatever this call started is stopped and its claims are dropped.
 */
export async function startRun(registry: Registry, options: StartOptions): Promise<{ run: RunView; reused: boolean }> {
  const deadline = performance.now() + options.timeoutMs
  const worktree = worktreeRoot(options.path)
  if (!existsSync(join(worktree, 'scripts/run-local.ts'))) throw new LaunchError(`${worktree} has no scripts/run-local.ts`)
  if (!existsSync(join(worktree, 'node_modules'))) {
    throw new LaunchError(`${worktree} has no dependencies. Run \`pnpm install --frozen-lockfile\` there first`)
  }
  const { commit, clean } = revisionOf(worktree)
  const launcher = identify(process.pid)
  if (!launcher) throw new LaunchError('cannot read /proc, which this command needs')

  const draft = {
    runId: randomUUID(), worktreeId: worktreeIdOf(worktree), worktree, candidateCommit: commit, clean,
    owner: options.owner, mode: options.mode, startedAt: new Date().toISOString(), readyAt: null,
    ...processScope(), launcher, servers: [],
  }
  const claim = await reserve(registry, draft, options.port)
  if ('existing' in claim) return { run: await waitFor(registry, claim.existing, options, commit, deadline), reused: true }

  let { run } = claim
  const folder = registry.runFolder(run.runId)
  const lockfile = lockfileHash(worktree)
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    for (let tries = 1, seen = 0; ; tries++) {
      for (const command of serverCommands(run, folder)) {
        run = { ...run, servers: [...run.servers, await launch(command, worktree, folder)] }
        if (!registry.update(run)) throw new LaunchError('another command stopped this run')
      }
      try {
        await untilReady(registry, run, options, deadline)
        break
      } catch (error) {
        const log = readFileSync(join(folder, 'server.log'), 'utf8')
        if (tries === SERVER_TRIES || !LOST_DEBUGGING_PORT.test(log.slice(seen))) throw error
        seen = log.length
        if ((await terminate({ roots: run.servers, worktree, graceful: false })).length > 0) throw error
        run = { ...run, servers: [] }
      }
    }
    if (revisionOf(worktree).commit !== commit) throw new LaunchError('the worktree moved to another commit during startup')
    if (lockfileHash(worktree) !== lockfile) throw new LaunchError('pnpm-lock.yaml changed during startup')
    run = { ...run, readyAt: new Date().toISOString() }
    if (!registry.update(run)) throw new LaunchError('another command stopped this run')
    return { run: await view(registry, run), reused: false }
  } catch (error) {
    const left = await terminate({ roots: run.servers, worktree, graceful: false })
    if (left.length === 0) registry.remove(run.runId)
    const reason = error instanceof Error ? error.message : String(error)
    throw new LaunchError([
      `${reason}. ${left.length === 0 ? 'Everything it started was stopped' : 'Some of its processes are still running; use `stop`'}.`,
      `Logs: ${folder}`,
    ].join('\n'), { cause: error })
  }
}

async function reserve(
  registry: Registry, draft: Omit<RunRecord, 'ports'>, port: number | undefined,
): Promise<{ existing: RunRecord } | { run: RunRecord }> {
  if (port !== undefined && DEFAULT_SERVER_PORTS.includes(port)) throw new LaunchError(`port ${port} is the default server's; choose another`)
  const unusable = new Set<number>()
  for (;;) {
    const free: number[] = port === undefined ? [] : [port]
    for (let next: number = PORT_RANGE.first; next <= PORT_RANGE.last && free.length < 2; next++) {
      if (!unusable.has(next) && next !== port) free.push(next)
    }
    const [workshop, second] = free
    if (workshop === undefined || second === undefined) throw new LaunchError(`no free port between ${PORT_RANGE.first} and ${PORT_RANGE.last}`)
    const run = { ...draft, ports: { workshop, backend: draft.mode === 'hot' ? second : workshop } }
    const result = registry.reserve(run, isOver)
    if (result !== 'reserved' && 'existing' in result) return result

    // Checked while holding the claim, so no other start can take the port between the check and the server.
    const taken = result === 'reserved' ? await firstInUse(run.ports) : result.taken
    if (taken === undefined) return { run }
    if (result === 'reserved') registry.remove(run.runId)
    if (taken === port) throw new LaunchError(`port ${port} is already in use`)
    unusable.add(taken)
  }
}

async function firstInUse(ports: RunRecord['ports']): Promise<number | undefined> {
  for (const port of new Set(Object.values(ports))) if (!await isFree(port)) return port
  return undefined
}

/** Starts one command as the leader of its own session, so it outlives this one and can be stopped as a whole. */
async function launch(
  { name, argv: [command = '', ...args], env }: ReturnType<typeof serverCommands>[number], cwd: string, folder: string,
): Promise<ProcessId> {
  const log = openSync(join(folder, `${name}.log`), 'a', 0o600)
  try {
    const child = spawn(command, args, { cwd, env, detached: true, stdio: ['ignore', log, log] })
    // Read straight away: even if it has already ended, its number is not reused before its exit is handled.
    const id = child.pid === undefined ? undefined : identify(child.pid)
    child.on('error', () => {})
    child.unref()
    if (!id) throw new LaunchError(`the ${name} could not be started`)
    return id
  } finally {
    closeSync(log)
  }
}

async function untilReady(registry: Registry, run: RunRecord, { timeoutMs, cancel }: StartOptions, deadline: number): Promise<void> {
  let problem: string | undefined = 'nothing was checked'
  while (problem) {
    if (cancel.aborted) throw new LaunchError('startup was cancelled')
    if (registry.find(run.worktreeId)?.runId !== run.runId) throw new LaunchError('another command stopped this run')
    if (!run.servers.every(isRunning)) throw new LaunchError('the server ended before it was ready')
    if (performance.now() > deadline) throw new LaunchError(`not ready after ${timeoutMs / 1_000} seconds: ${problem}`)
    problem = await readinessProblem(run)
    if (problem) await sleep(500)
  }
}

/** Waits for the run another command started. It is never stopped from here. */
async function waitFor(
  registry: Registry, existing: RunRecord, options: StartOptions, commit: string, deadline: number,
): Promise<RunView> {
  const stopFirst = 'Run `stop` first'
  if (existing.candidateCommit !== commit) {
    throw new LaunchError(`this worktree already runs ${existing.candidateCommit.slice(0, 9)}, but ${commit.slice(0, 9)} is checked out. ${stopFirst}`)
  }
  if (existing.mode !== options.mode) throw new LaunchError(`this worktree already runs in ${existing.mode} mode. ${stopFirst}`)
  if (options.port !== undefined && options.port !== existing.ports.workshop) {
    throw new LaunchError(`this worktree already runs on port ${existing.ports.workshop}. ${stopFirst}`)
  }
  for (;;) {
    const run = registry.find(existing.worktreeId)
    if (run?.runId !== existing.runId) throw new LaunchError('the start this was waiting for did not succeed')
    const now = await view(registry, run)
    // Healthy before `readyAt` means the other start is still making its last checks.
    if (now.health === 'healthy' && (now.readyAt !== null || !isRunning(run.launcher))) return now
    if (now.health !== 'starting' && now.health !== 'healthy') throw new LaunchError(`this worktree's run is ${now.health}: ${now.reason}. ${stopFirst}`)
    if (options.cancel.aborted) throw new LaunchError('stopped waiting. The other start continues')
    if (performance.now() > deadline) throw new LaunchError(`still starting after ${options.timeoutMs / 1_000} seconds: ${now.reason}. ${stopFirst}`)
    await sleep(500)
  }
}

export type StopOptions = { path: string; runId?: string | undefined; forget?: boolean }

/** Stops the worktree's run and nothing else. Returns its id, or undefined when there was none. */
export async function stopRun(registry: Registry, { path, runId, forget = false }: StopOptions): Promise<string | undefined> {
  const run = registry.find(worktreeIdOf(rootOf(path)))
  if (!run) {
    if (runId !== undefined) throw new LaunchError(`this worktree has no run ${runId}`)
    return undefined
  }
  if (runId !== undefined && runId !== run.runId) throw new LaunchError(`this worktree's run is ${run.runId}, not ${runId}`)
  if (!isFromEarlierBoot(run)) {
    if (!isVisible(run)) {
      if (!forget) {
        throw new LaunchError('this run was started in another container or sandbox. Stop it there, or drop its record with --forget if that is gone')
      }
    } else {
      const left = await terminate({ roots: run.servers, worktree: run.worktree, graceful: run.readyAt !== null })
      if (left.length > 0) throw new LaunchError(`still running after SIGKILL: ${left.map(({ pid }) => pid).join(', ')}`)
    }
  }
  registry.remove(run.runId)
  rmSync(registry.runFolder(run.runId), { recursive: true, force: true })
  return run.runId
}
