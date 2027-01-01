/** Runs one sequence in one fresh session, within its budget, and records what really happened. */
import { createChecker, isBaseline, type AssertionId } from './assertions.ts'
import {
  actionSchema, ASSERTIONS, fixtureFingerprint, identitySchema, observationSchema,
  type Action, type Build, type Failure, type Fixture, type Identity, type Planner, type RecordedAction, type TrialDriver,
} from './contract.ts'

type Phase = 'open' | 'identify' | 'observe' | 'plan' | 'perform'

export type Ending =
  | { status: 'completed' }
  /** Every action ran, but none gave a reason to check anything. */
  | { status: 'nothing_checked' }
  | { status: 'failed'; failure: Failure }
  /** A replayed action was not offered, so the sequence could not be followed. */
  | { status: 'blocked'; step: number }
  | { status: 'mismatch'; fields: string[] }
  | { status: 'budget_stop'; limit: 'actions' | 'time' }
  | { status: 'cancelled' }
  /** Only a code: a driver's own error text could hold anything. */
  | { status: 'infrastructure_error'; code: `${Phase}_failed` | 'baseline_changed' | 'context_reused' | 'no_worker' }

export interface SessionRecord {
  runId: string
  /** Null until the driver has reported a valid one. */
  identity: Identity | null
  actions: RecordedAction[]
  checks: Record<AssertionId, number>
  plannerCalls: number
  elapsedMs: number
  ending: Ending
  /** `failed` means that a browser or its storage may still be there. */
  cleanup: 'closed' | 'failed'
}

export interface SessionRequest {
  driver: TrialDriver
  runId: string
  build: Build
  fixture: Fixture
  budget: { maxActions: number; maxMs: number }
  cleanupMs: number
  planner: Planner
  /** Set for a replay: stop at the first action that is not offered. */
  strict: boolean
  signal: AbortSignal
  /** Contexts and storage that were used before. Shared by every session of a run. */
  used: Set<string>
}

class Halt extends Error {
  ending: Ending
  constructor(ending: Ending) {
    super(ending.status)
    this.ending = ending
  }
}

export const newRecord = (runId: string, ending: Ending): SessionRecord => ({
  runId, identity: null, actions: [], plannerCalls: 0, elapsedMs: 0, ending, cleanup: 'closed',
  checks: { 'saved-value-survives-reload': 0, 'one-write-per-save': 0, 'refused-after-revocation': 0 },
})

/** A planner that repeats a list. */
export function followList(actions: readonly Action[]): Planner {
  return { next: async ({ step }) => actions[step] ?? null }
}

export async function runSession(request: SessionRequest): Promise<SessionRecord> {
  const { driver, runId, build, fixture, budget, planner, signal, used } = request
  const record = newRecord(runId, { status: 'cancelled' })
  if (signal.aborted) return record

  const started = performance.now()
  const elapsed = () => Math.round(performance.now() - started)
  const abort = new AbortController()
  const stopped = new Promise<never>((_, reject) => {
    abort.signal.addEventListener('abort', () => reject(abort.signal.reason), { once: true })
  })
  // It is raced below, and is also rejected after the last race.
  stopped.catch(() => {})
  const stop = (ending: Ending) => abort.abort(new Halt(ending))
  const cancel = () => stop({ status: 'cancelled' })
  signal.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(() => stop({ status: 'budget_stop', limit: 'time' }), budget.maxMs)
  /** A driver or planner that ignores the signal cannot hold up the run. */
  const orStop = <T>(work: Promise<T>): Promise<T> => Promise.race([stopped, work])

  let phase: Phase = 'open'
  const opening = (async () => driver.open({ runId, build, fixture: structuredClone(fixture), signal: abort.signal }))()
  try {
    const session = await orStop(opening)
    const observe = async () => {
      phase = 'observe'
      return observationSchema.parse(await orStop(session.observe(abort.signal)))
    }
    phase = 'identify'
    const identity = identitySchema.parse(session.identity)
    record.identity = identity
    const fields = [
      ...(identity.build.revision === build.revision ? [] : ['revision']),
      ...(identity.build.fingerprint === build.fingerprint ? [] : ['build']),
      ...(identity.fixtureFingerprint === fixtureFingerprint(fixture) ? [] : ['fixture']),
    ]
    if (fields.length > 0) throw new Halt({ status: 'mismatch', fields })
    const places = [`context:${identity.contextId}`, `storage:${identity.storageId}`]
    if (places.some((place) => used.has(place))) throw new Halt({ status: 'infrastructure_error', code: 'context_reused' })
    for (const place of places) used.add(place)

    let observation = await observe()
    if (!isBaseline(fixture, observation)) throw new Halt({ status: 'infrastructure_error', code: 'baseline_changed' })

    const checker = createChecker(fixture)
    for (let step = 0; ; step += 1) {
      // Timers do not fire while promises settle back to back, so the clock is read as well.
      if (elapsed() >= budget.maxMs) throw new Halt({ status: 'budget_stop', limit: 'time' })
      phase = 'plan'
      record.plannerCalls += 1
      const planned = await orStop(planner.next({ step, observation: structuredClone(observation) }, abort.signal))
      if (planned === null) break
      if (step >= budget.maxActions) throw new Halt({ status: 'budget_stop', limit: 'actions' })
      const action = actionSchema.parse(planned)
      if (!isAllowed(fixture, action)) throw new Error('outside the action space')

      phase = 'perform'
      const entry: RecordedAction = { action, atMs: elapsed(), outcome: 'unknown' }
      record.actions.push(entry)
      const outcome = await orStop(session.perform(action, abort.signal))
      if (outcome !== 'performed' && outcome !== 'unavailable') throw new Error('not an outcome')
      entry.outcome = outcome
      if (outcome === 'unavailable' && request.strict) throw new Halt({ status: 'blocked', step })

      observation = await observe()
      if (outcome === 'unavailable') continue
      const { checked, failure } = checker.after(action, observation)
      for (const assertion of checked) record.checks[assertion] += 1
      if (failure) throw new Halt({ status: 'failed', failure })
    }
    record.ending = { status: ASSERTIONS.some((assertion) => record.checks[assertion] > 0) ? 'completed' : 'nothing_checked' }
  } catch (error) {
    record.ending = error instanceof Halt ? error.ending : { status: 'infrastructure_error', code: `${phase}_failed` }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
    abort.abort()
    record.elapsedMs = elapsed()
  }
  // Also covers a session that only finishes opening after the run was stopped.
  record.cleanup = await finishes(opening.then((session) => session.close(), () => {}), request.cleanupMs) ? 'closed' : 'failed'
  return record
}

/** Keeps a planner, which may be a model, inside what the fixture offers. */
function isAllowed({ inputs, drafts }: Fixture, action: Action): boolean {
  if (action.kind === 'fill') return inputs[action.field].includes(action.value)
  if (action.kind === 'select-draft') return drafts.some(({ draftId }) => draftId === action.draftId)
  return true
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
