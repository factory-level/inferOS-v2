import { spawn } from 'node:child_process'
import { gitEnv } from '../git.ts'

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

/** The environment for stages: ours, without color or Git's hook variables. */
export function stageEnvironment(): NodeJS.ProcessEnv {
  // The seed pins the generated cases of property tests, so a verdict depends only on the code.
  return { FAST_CHECK_SEED: '1', ...gitEnv(), NO_COLOR: '1', FORCE_COLOR: '0' }
}

/**
 * Runs a program and everything it starts as one process group. The whole group is killed when the
 * time is up, when `signal` aborts, and when the program itself ends.
 */
export function runProcess(command: string, args: string[], options: {
  cwd: string
  timeoutMilliseconds: number
  signal?: AbortSignal | undefined
  /** Defaults to `stageEnvironment()`. */
  env?: NodeJS.ProcessEnv
}): Promise<ProcessResult> {
  const started = performance.now()
  const child = spawn(command, args, {
    cwd: options.cwd, detached: true, env: options.env ?? stageEnvironment(), stdio: ['ignore', 'pipe', 'pipe'],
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

  // A leftover grandchild would hold our pipes open, and `close` would never come.
  child.on('exit', killGroup)
  return new Promise<ProcessResult>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code) => {
      resolve({ code, timedOut, output, milliseconds: Math.round(performance.now() - started) })
    })
  }).finally(() => {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', killGroup)
  })
}
