import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

const SUPERVISOR = fileURLToPath(new URL('./supervisor.ts', import.meta.url))
const MAX_TIMER_MS = 2 ** 31 - 1
/** Only the end of a long output is kept, so a chatty command cannot use up memory. */
const KEPT_CHARACTERS = 4_000_000

const commandEnd = z.object({ code: z.number().nullable(), error: z.string().optional() })

export type Finished = {
  /** `failed-to-start` includes a missing program. */
  ending: 'exited' | 'timed-out' | 'cancelled' | 'failed-to-start'
  /** Null unless the command exited by itself. */
  code: number | null
  stdout: string
  /** Both streams, in the order they arrived. */
  output: string
}

export type RunOptions = {
  cwd: string
  timeoutMs: number
  cancel: AbortSignal
  input?: string
  env?: NodeJS.ProcessEnv
  onStart?: (supervisorPid: number) => void
}

/** Runs a command without a shell. Nothing it started is left running when this resolves. */
export async function runCommand([command, ...args]: readonly string[], options: RunOptions): Promise<Finished> {
  if (command === undefined) throw new Error('No command given.')
  if (options.cancel.aborted) return { ending: 'cancelled', code: null, stdout: '', output: '' }

  const child = spawn(process.execPath, [SUPERVISOR, command, ...args], {
    cwd: options.cwd,
    env: options.env ?? process.env,
    // Its own process group, so Ctrl-C reaches only the runner, which then stops the group in order.
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
  })

  let stopped: 'timed-out' | 'cancelled' | undefined
  let result: z.infer<typeof commandEnd> | undefined
  let stdout = ''
  let output = ''

  const stop = (reason: 'timed-out' | 'cancelled') => {
    if (stopped || result) return
    stopped = reason
    if (child.connected) child.disconnect()
  }
  const onCancel = () => stop('cancelled')
  const timer = setTimeout(() => stop('timed-out'), Math.min(options.timeoutMs, MAX_TIMER_MS))
  options.cancel.addEventListener('abort', onCancel)

  child.on('message', (message: unknown) => { result = commandEnd.parse(message) })
  child.stdout?.setEncoding('utf8').on('data', (text: string) => {
    stdout = (stdout + text).slice(-KEPT_CHARACTERS)
    output = (output + text).slice(-KEPT_CHARACTERS)
  })
  child.stderr?.setEncoding('utf8').on('data', (text: string) => { output = (output + text).slice(-KEPT_CHARACTERS) })
  // A command that never reads its input closes the pipe early, which is fine.
  child.stdin?.on('error', () => {})
  child.stdin?.end(options.input ?? '')

  try {
    // Not the child's own `close`: Node never sends it after `disconnect()` was called on this side.
    // `disconnect` is here so that the last message has been read.
    const ended = Promise.all([
      once(child, 'exit'), once(child, 'disconnect'),
      ...[child.stdout, child.stderr].map((stream) => stream && once(stream, 'close')),
    ])
    if (child.pid !== undefined) options.onStart?.(child.pid)
    await ended
  } finally {
    clearTimeout(timer)
    options.cancel.removeEventListener('abort', onCancel)
  }

  if (stopped) return { ending: stopped, code: null, stdout, output }
  if (result?.error !== undefined) return { ending: 'failed-to-start', code: null, stdout, output: result.error }
  return { ending: 'exited', code: result?.code ?? null, stdout, output }
}

/** Waits for a process group left by a killed runner. Returns false if it is still there. */
export async function groupIsGone(leaderPid: number, waitMs = 10_000): Promise<boolean> {
  const deadline = performance.now() + waitMs
  while (isAlive(-leaderPid)) {
    if (performance.now() > deadline) return false
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return true
}

/** Signal 0 only asks whether the process, or for a negative number the process group, exists. */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return !(error instanceof Error && 'code' in error && error.code === 'ESRCH')
  }
}
