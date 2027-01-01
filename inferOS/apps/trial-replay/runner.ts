/** Runs trials within their limits and records what really happened. What a trial does is up to the caller. */

import { once } from 'node:events'

export interface Step<Action> {
  action: Action
  /** Since the run started. */
  atMs: number
  /** `unknown` when the run ended before the step was finished: it may or may not have happened. */
  outcome: 'performed' | 'unavailable' | 'unknown'
}

type Stopped = { status: 'budget_stop'; limit: 'actions' | 'time' } | { status: 'cancelled' }
/** What can go wrong besides a broken rule. Each kind of trial adds its own details. */
export interface ProblemShape { status: 'mismatch' | 'unconfirmed' | 'infrastructure_error' }

export type EndingOf<Failure, Problem extends ProblemShape> =
  | { status: 'completed' }
  /** Every action ran, but none gave a reason to check anything. Not a pass. */
  | { status: 'nothing_checked' }
  | { status: 'failed'; failure: Failure }
  /** A replayed action was not offered, so the sequence could not be followed. */
  | { status: 'blocked'; step: number }
  | Stopped
  | Problem

export interface RunRecord<Action, Ending> {
  runId: string
  actions: Step<Action>[]
  /** How often each rule was checked. */
  checks: Record<string, number | undefined>
  plannerCalls: number
  elapsedMs: number
  ending: Ending
  /** `failed` means that a browser or its storage may still be there. */
  cleanup: 'closed' | 'failed'
}

export interface RunLimits<Action> {
  budget: { maxActions: number; maxMs: number }
  cleanupMs: number
  /** Set for a replay: stop at the first action that is not offered. */
  strict: boolean
  signal: AbortSignal
  onAction?: ((step: Step<Action>) => void) | undefined
}

/** An open session, ready for its first action. */
export interface Steps<Action, Failure> {
  /** The next valid action, or null when finished. */
  next(step: number): Promise<Action | null>
  perform(action: Action): Promise<'performed' | 'unavailable'>
  /** The rules that this step gave a reason to check, and the failure if one broke. */
  check(action: Action, outcome: 'performed' | 'unavailable'): Promise<{ checked: readonly string[]; failure?: Failure }>
}

export interface Scenario<Session, Action, Failure, Problem> {
  open(stop: AbortSignal): Promise<Session>
  /** Makes sure that this is the right session before anything is done in it. */
  start(session: Session, stop: AbortSignal): Promise<Steps<Action, Failure> | { problem: Problem }>
  explain(error: unknown): Problem
}

class Halt extends Error {
  ending: Stopped
  constructor(ending: Stopped) {
    super(ending.status)
    this.ending = ending
  }
}

/** Opens a session, follows it to its end and closes it. Everything that happens goes into `record`. */
export async function runSequence<Session extends { close(): Promise<void> }, Action, Failure, Problem extends ProblemShape>(
  record: RunRecord<Action, EndingOf<Failure, Problem>>,
  { budget, cleanupMs, strict, signal, onAction }: RunLimits<Action>,
  scenario: Scenario<Session, Action, Failure, Problem>,
): Promise<void> {
  if (signal.aborted) {
    record.ending = { status: 'cancelled' }
    return
  }
  const started = performance.now()
  const elapsed = () => Math.round(performance.now() - started)
  const abort = new AbortController()
  const stop = abort.signal
  const cancel = () => abort.abort(new Halt({ status: 'cancelled' }))
  signal.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(() => abort.abort(new Halt({ status: 'budget_stop', limit: 'time' })), budget.maxMs)
  const opening = (async () => scenario.open(stop))()

  const follow = async (): Promise<EndingOf<Failure, Problem>> => {
    const session = await opening
    stop.throwIfAborted()
    const steps = await scenario.start(session, stop)
    if ('problem' in steps) return steps.problem
    let hasChecked = false
    for (let step = 0; ; step += 1) {
      stop.throwIfAborted()
      // Timers do not fire while promises settle back to back, so the clock is read as well.
      if (elapsed() >= budget.maxMs) return { status: 'budget_stop', limit: 'time' }
      record.plannerCalls += 1
      const action = await steps.next(step)
      stop.throwIfAborted()
      if (action === null) return { status: hasChecked ? 'completed' : 'nothing_checked' }
      if (step >= budget.maxActions) return { status: 'budget_stop', limit: 'actions' }
      const entry: Step<Action> = { action, atMs: elapsed(), outcome: 'unknown' }
      record.actions.push(entry)
      onAction?.(entry)
      // Cancelling may have happened just now, and then nothing more may be done.
      stop.throwIfAborted()
      const outcome = await steps.perform(action)
      stop.throwIfAborted()
      entry.outcome = outcome
      if (outcome === 'unavailable' && strict) return { status: 'blocked', step }
      const { checked, failure } = await steps.check(action, outcome)
      stop.throwIfAborted()
      for (const rule of checked) record.checks[rule] = (record.checks[rule] ?? 0) + 1
      hasChecked ||= checked.length > 0
      if (failure !== undefined) return { status: 'failed', failure }
    }
  }

  try {
    record.ending = await Promise.race([follow(), rejectOn(stop)])
  } catch (error) {
    const reason: unknown = stop.reason
    record.ending = reason instanceof Halt ? reason.ending : scenario.explain(error)
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
    abort.abort()
    record.elapsedMs = elapsed()
  }
  // Also covers a session that only finishes opening after the run was stopped.
  record.cleanup = await finishes(opening.then((session) => session.close(), () => {}), cleanupMs) ? 'closed' : 'failed'
}

/** To race against work that may ignore the signal, so that it cannot hold up the run. */
export async function rejectOn(stop: AbortSignal): Promise<never> {
  if (!stop.aborted) await once(stop, 'abort')
  throw new Error('stopped')
}

/** Whether the work succeeds in time. */
function finishes(work: Promise<void>, limitMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), limitMs)
    const settle = (succeeded: boolean) => () => {
      clearTimeout(timer)
      resolve(succeeded)
    }
    work.then(settle(true), settle(false))
  })
}

/** Runs the jobs side by side. Results come in the order of the jobs, whichever ended first. */
export function runSideBySide<Job, Result extends { cleanup: 'closed' | 'failed' }>(
  jobs: readonly Job[], workers: number,
  play: (job: Job, signal: AbortSignal) => Promise<Result>,
  /** The result of a job that never ran: it was cancelled while it waited, or no worker was left. */
  skip: (job: Job, isCancelled: boolean) => Result,
) {
  const entries = jobs.map((job) => ({ job, abort: new AbortController() }))
  const results = new Map<Job, Result>()
  const waiting = entries.values()
  const work = async () => {
    for (const { job, abort } of waiting) {
      const result = await play(job, abort.signal)
      results.set(job, result)
      // The old session may still be taking up room, so this worker does not open another one.
      if (result.cleanup === 'failed') return
    }
  }
  return {
    /** Stops the matching jobs, running or waiting. The others carry on. Returns how many matched. */
    cancel(matches: (job: Job) => boolean): number {
      const found = entries.filter(({ job }) => matches(job))
      for (const { abort } of found) abort.abort()
      return found.length
    },
    done: Promise.all(Array.from({ length: workers }, work))
      .then(() => entries.map(({ job, abort }) => results.get(job) ?? skip(job, abort.signal.aborted))),
  }
}

/** How often each name occurs. */
export function tally(names: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const name of names) counts[name] = (counts[name] ?? 0) + 1
  return counts
}

interface Counted { actions: readonly Step<{ kind: string }>[]; planner: { kind: 'scripted' | 'model' }; plannerCalls: number }

export function totalsOf(trials: readonly Counted[], elapsedMs: number) {
  const modelCalls = trials.reduce((total, { planner, plannerCalls }) => total + (planner.kind === 'model' ? plannerCalls : 0), 0)
  return {
    actionsByKind: tally(trials.flatMap(({ actions }) => actions.filter(({ outcome }) => outcome === 'performed').map(({ action }) => action.kind))),
    totals: {
      actions: trials.reduce((total, { actions }) => total + actions.length, 0),
      elapsedMs,
      /** Calls made to model planners, finished or not. Their price is not known here. */
      modelCalls, modelCostUsd: modelCalls === 0 ? 0 : null,
    },
  }
}
