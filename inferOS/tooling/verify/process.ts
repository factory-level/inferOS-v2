import { spawn } from 'node:child_process'

/** What a finished process left behind. */
export interface ProcessResult {
  /** Null when a signal ended it. */
  code: number | null
  timedOut: boolean
  /** The end of stdout and stderr, interleaved. */
  output: string
  milliseconds: number
}

/** Enough for any summary. A runaway stage must not fill our memory. */
const KEPT_CHARACTERS = 1024 * 1024

/** Git sets these inside hooks, where they would point a stage at the wrong checkout. */
const HOOK_VARIABLES = [
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY',
]

/** The environment for stages: ours, without color or Git's hook variables. */
export function stageEnvironment(): NodeJS.ProcessEnv {
  // The seed pins the generated cases of property tests, so a verdict depends only on the code.
  const env: NodeJS.ProcessEnv = { FAST_CHECK_SEED: '1', ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' }
  for (const name of HOOK_VARIABLES) delete env[name]
  return env
}

/**
 * Runs a Node script and everything it starts as one process group. The whole group is killed when
 * the time is up, when `signal` aborts, and when the script itself ends.
 */
export function runNode(
  argv: string[], options: { cwd: string; timeoutMilliseconds: number; signal?: AbortSignal },
): Promise<ProcessResult> {
  const started = performance.now()
  const { promise, resolve, reject } = Promise.withResolvers<ProcessResult>()
  const child = spawn(process.execPath, argv, {
    cwd: options.cwd, detached: true, env: stageEnvironment(), stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  let timedOut = false
  const keep = (chunk: string) => { output = (output + chunk).slice(-KEPT_CHARACTERS) }
  child.stdout.setEncoding('utf8').on('data', keep)
  child.stderr.setEncoding('utf8').on('data', keep)

  const killGroup = () => {
    if (child.pid === undefined) return
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      // The group has already ended.
    }
  }
  const timer = setTimeout(() => {
    timedOut = true
    killGroup()
  }, options.timeoutMilliseconds)
  options.signal?.addEventListener('abort', killGroup, { once: true })
  if (options.signal?.aborted) killGroup()

  child.on('error', reject)
  // A leftover grandchild would hold our pipes open, and `close` would never come.
  child.on('exit', killGroup)
  child.on('close', (code) => {
    resolve({ code, timedOut, output, milliseconds: Math.round(performance.now() - started) })
  })
  return promise.finally(() => {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', killGroup)
  })
}
