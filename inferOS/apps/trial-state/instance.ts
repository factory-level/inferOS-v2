import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { closeSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { peakMemoryMiB } from './processes.ts'
import { fromWorker, type Done, type Step } from './protocol.ts'
import { attemptEnvironment, attemptPaths, type Attempt, type Outcome, type Trials } from './trials.ts'

/** The attempt's process could not answer. `outcome` says what that means for the attempt. */
export class InstanceFailure extends Error {
  readonly outcome: Outcome
  constructor(outcome: Outcome, message: string) {
    super(message)
    this.outcome = outcome
  }
}

export interface RequestOptions { timeoutMs?: number; signal?: AbortSignal }

export interface Instance {
  pid: number
  startMs: number
  /** Does one step in the process. Its answer shows the state as that process sees it. */
  perform(step: Step, options?: RequestOptions): Promise<Done>
  peakMemoryMiB(): number | null
}

const INFEROS = join(import.meta.dirname, '../..')

/**
 * Starts a process on the attempt's own folders. Node refuses it files outside them and child
 * processes. That does not cover `node:sqlite` paths or the network, so it is a guard against
 * mistakes, not a sandbox.
 */
export async function startInstance(
  trials: Pick<Trials, 'recordProcess' | 'stopProcesses'>, { claim, folder }: Pick<Attempt, 'claim' | 'folder'>,
  { heapMiB = 128, ...request }: RequestOptions & { heapMiB?: number } = {},
): Promise<Instance> {
  const started = performance.now()
  const { store, tmp, logs } = attemptPaths(folder)
  const logFile = join(logs, 'worker.log')
  const log = openSync(logFile, 'a', 0o600)
  const readable = [join(INFEROS, 'apps/trial-state'), join(INFEROS, 'infra/sqlite'), join(INFEROS, 'package.json'),
    join(INFEROS, 'node_modules/zod'), join(INFEROS, '../node_modules'), folder]
  const child = spawn(process.execPath, [
    '--permission', ...readable.map((path) => `--allow-fs-read=${path}`), `--allow-fs-write=${folder}`,
    `--max-old-space-size=${heapMiB}`, join(import.meta.dirname, 'worker.ts'),
  ], { cwd: tmp, env: attemptEnvironment(folder), stdio: ['ignore', log, log, 'ipc'], detached: true })
  closeSync(log)
  // A process that ends between two requests must not bring this one down.
  child.on('error', () => undefined)

  const ask = async (message: object, { timeoutMs = 10_000, signal }: RequestOptions): Promise<Done> => {
    if (child.exitCode !== null || child.signalCode !== null) throw new InstanceFailure('crashed', 'the process has already ended')
    // Between requests the process does not keep its manager running. During one, it has to.
    child.ref()
    child.channel?.ref()
    const settled = new AbortController()
    const limit = AbortSignal.any([settled.signal, AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])])
    try {
      const answer = Promise.race([
        once(child, 'message', { signal: limit }).then(([reply]: unknown[]) => fromWorker.parse(reply)),
        once(child, 'exit', { signal: limit }).then(() => undefined),
      ])
      child.send(message, () => undefined)
      const reply = await answer
      if (reply?.kind === 'done') return reply
      if (reply?.kind === 'failed') throw Object.assign(new Error(reply.message), { code: reply.code })
      // V8 prints this line before it gives up. Nothing else in the log is looked at.
      const full = readFileSync(logFile, 'utf8').includes('JavaScript heap out of memory')
      throw full
        ? new InstanceFailure('resource_failure', `the process used up its ${heapMiB} MiB heap`)
        : new InstanceFailure('crashed', 'the process ended by itself')
    } catch (error) {
      if (signal?.aborted) throw new InstanceFailure('cancelled', 'cancelled while the process was working')
      if (limit.aborted) throw new InstanceFailure('timed_out', 'no answer in the time allowed')
      throw error
    } finally {
      settled.abort()
      child.unref()
      child.channel?.unref()
    }
  }

  const { pid } = child
  if (pid === undefined) throw new InstanceFailure('resource_failure', 'the host could not start a process')
  try {
    trials.recordProcess(claim, pid)
  } catch (error) {
    child.kill('SIGKILL') // Still our own child, so the number cannot have been reused.
    throw error
  }
  await ask({ kind: 'open', store, claim }, request)
  return {
    pid, startMs: Math.round(performance.now() - started),
    perform: (step, options = {}) => ask({ kind: 'step', step }, options),
    peakMemoryMiB: () => peakMemoryMiB(pid),
  }
}
