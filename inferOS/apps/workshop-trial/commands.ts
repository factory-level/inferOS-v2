import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { attemptEnvironment, attemptPaths } from '../trial-state/trials.ts'
import { identify, terminate, type ProcessId } from '../workshop-launch/processes.ts'

export type Command = {
  /** How errors name it. */
  name: string
  argv: [program: string, ...args: string[]]
  cwd: string
  env: NodeJS.ProcessEnv
  /** Ends the command and everything in its session. */
  signal: AbortSignal
  /** Called once it runs, so that it can be found again if this process dies. */
  onStart?: (id: ProcessId) => void
}

const KEPT_OUTPUT = 64_000
/** Before SIGKILL. Long enough for the launcher to stop its own servers. */
export const GRACE_MS = 30_000

/** Runs one command in its own session and returns its output. Nothing in that session is left when this settles. */
export async function run({ name, argv: [program, ...args], cwd, env, signal, onStart }: Command): Promise<string> {
  signal.throwIfAborted()
  const child = spawn(program, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const id = child.pid === undefined ? undefined : identify(child.pid)
  let [out, err] = ['', '']
  child.stdout.setEncoding('utf8').on('data', (text: string) => { out = (out + text).slice(-KEPT_OUTPUT) })
  child.stderr.setEncoding('utf8').on('data', (text: string) => { err = (err + text).slice(-KEPT_OUTPUT) })
  const closed = once(child, 'close', { signal })
  closed.catch(() => undefined)
  child.on('error', () => undefined)

  let failure: unknown
  try {
    if (id) onStart?.(id)
    await closed
  } catch (error) {
    failure = error
  }
  const left = id ? await terminate({ roots: [id], worktree: cwd, graceful: false, graceMs: GRACE_MS }) : []
  const said = (err.trim() || out.trim()).slice(-2_000)
  if (left.length > 0) throw new Error(`${name} is still running: ${left.map(({ pid }) => pid).join(', ')}`)
  if (signal.aborted) throw new Error(`${name} was interrupted. ${said}`.trim(), { cause: failure })
  if (failure) throw failure
  if (child.exitCode !== 0) throw new Error(`${name} failed (${child.exitCode ?? child.signalCode}): ${said}`)
  return out
}

/** Git sets these inside hooks, where they would point a command at the wrong checkout. */
export const developerEnvironment = (): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|PREFIX|COMMON_DIR|OBJECT_DIRECTORY)$/.test(name)))

/**
 * The whole environment of everything an attempt runs. Only `PATH` and the language come from the caller, so
 * tokens, logins and personal settings stay out. `packages` holds downloaded packages for all attempts.
 */
export function workshopEnvironment(folder: string, packages: string): Record<string, string> {
  const { PATH = '', LANG = 'C.UTF-8' } = process.env
  return {
    ...attemptEnvironment(folder), PATH, LANG,
    INFEROS_WORKSHOP_POLLING: '1',
    XDG_STATE_HOME: join(attemptPaths(folder).home, '.state'),
    // pnpm notes here which lockfiles passed its release-age check. Without that, every attempt would ask the registry again.
    pnpm_config_cache_dir: join(packages, 'pnpm-cache'),
    XDG_DATA_HOME: packages, COREPACK_HOME: join(packages, 'corepack'), COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
    // pnpm would otherwise link every worktree to the same files, so an edit in one would show up in the others.
    pnpm_config_package_import_method: 'copy',
  }
}
