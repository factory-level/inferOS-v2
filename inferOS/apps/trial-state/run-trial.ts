import type { RunIdentity } from './identity.ts'
import { InstanceFailure, startInstance, type Instance } from './instance.ts'
import type { Step } from './protocol.ts'
import { classifyFailure, type Evidence, type Outcome, type Trials } from './trials.ts'

export interface TrialResult {
  evidence: Evidence
  queuedMs: number
  /** From the free place to a process that answers. */
  coldStartMs: number | null
  peakMemoryMiB: number | null
}

/**
 * Runs the steps in a fresh attempt and leaves nothing running or stored, whatever happens. Rejects
 * only if the attempt never got ready, or could not be cleaned up.
 */
export async function runTrial(
  trials: Trials, run: RunIdentity, steps: readonly Step[],
  { timeoutMs = 10_000, signal, heapMiB }: { timeoutMs?: number; signal?: AbortSignal; heapMiB?: number } = {},
): Promise<TrialResult> {
  const attempt = await trials.start(run, { scenario: steps, ...(signal && { signal }) })
  const inBudget = attempt.deadline - Date.now() > timeoutMs
  const until = performance.now() + (inBudget ? timeoutMs : Math.max(1, attempt.deadline - Date.now()))
  const options = () => ({ timeoutMs: Math.max(1, Math.ceil(until - performance.now())), ...(signal && { signal }) })
  let instance: Instance | undefined
  let peakMemoryMiB: number | null = null
  let result: [Outcome, string | null] = ['passed', null]
  try {
    instance = await startInstance(trials, attempt, { ...options(), ...(heapMiB !== undefined && { heapMiB }) })
    for (const [index, step] of steps.entries()) {
      const { held } = await instance.perform(step, options())
      peakMemoryMiB = instance.peakMemoryMiB()
      if (!held) {
        result = ['product_defect', `step ${index + 1} did not find the expected value`]
        break
      }
    }
  } catch (error) {
    result = error instanceof InstanceFailure
      ? [error.outcome === 'timed_out' && !inBudget ? 'budget_exhausted' : error.outcome, error.message]
      : [classifyFailure(error, signal), 'a step could not be carried out']
  }
  return {
    evidence: await trials.finish(attempt.claim, ...result), queuedMs: attempt.queuedMs, peakMemoryMiB,
    coldStartMs: instance === undefined ? null : attempt.setupMs + instance.startMs,
  }
}
