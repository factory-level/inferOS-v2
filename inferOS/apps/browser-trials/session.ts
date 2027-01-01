/** Runs one sequence on one fresh attempt, within its budget, and records what really happened. */
import { fingerprint } from '../trial-replay/contract.ts'
import { rejectOn, runSequence, type EndingOf, type RunLimits, type RunRecord, type Steps } from '../trial-replay/runner.ts'
import type { Observer } from '../workshop-journey/observer.ts'
import { describeError, Incomplete, Mismatch } from '../workshop-journey/outcome.ts'
import {
  actionSchema, judge, type Action, type AssertionId, type Build, type Failure, type FaultName, type RecordedAction,
} from './contract.ts'
import type { Attempt, Driver, Session } from './driver.ts'

/** Supplies a new seeded workspace for every call. `base` is the known-good revision. */
export type Provision = (request: { runId: string; build: 'candidate' | 'base' }) => Promise<Attempt>

export type Problem =
  /** Another build answered than the one that was recorded. */
  | { status: 'mismatch' }
  /** The page did something unexpected that no rule describes. */
  | { status: 'unconfirmed'; reason: string }
  | { status: 'infrastructure_error'; reason: string }
export type Ending = EndingOf<Failure, Problem>

export interface SessionRecord extends RunRecord<Action, Ending> {
  /** From the run manifest. */
  attempt: { runId: string; worktreeId: string } | null
  /** Identifies the workspace without naming it. */
  storage: string | null
  fault: FaultName
  build: Build | null
  browser: string | null
  checks: Partial<Record<AssertionId, number>>
  /** Everything stored for the fixture once the browser had closed. */
  stored: string | null
}

export type Next = (view: { step: number; actions: readonly RecordedAction[] }, signal: AbortSignal) => Promise<unknown>
export const followList = (actions: readonly Action[]): Next => async ({ step }) => actions[step] ?? null

export interface SessionRequest extends RunLimits<Action> {
  provision: Provision
  driver: Driver
  /** Workspaces that were used before. */
  used: Set<string>
  runId: string
  build: 'candidate' | 'base'
  /** The build every run must report. The first run fills it in when it is not known yet. */
  pin: { build?: Build }
  fault: FaultName
  next: Next
}

export const newRecord = (runId: string, fault: FaultName, ending: Ending): SessionRecord => ({
  runId, attempt: null, storage: null, fault, build: null, browser: null, actions: [], checks: {}, plannerCalls: 0,
  elapsedMs: 0, ending, cleanup: 'closed', stored: null,
})

/** Also returns the attempt, so that its stored state can be read again later. The caller releases it. */
export async function runSession(request: SessionRequest): Promise<{ record: SessionRecord; attempt: Attempt | undefined }> {
  const { provision, driver, runId, build, fault, used } = request
  const record = newRecord(runId, fault, { status: 'cancelled' })
  if (request.signal.aborted) return { record, attempt: undefined }
  const workspace = (async () => provision({ runId, build }))()
  await runSequence(record, request, {
    async open(stop) {
      const attempt = await Promise.race([workspace, rejectOn(stop)])
      claim(attempt, used, record)
      return driver.open(attempt, fault, stop)
    },
    start: async (session: Session, stop) => stepsOn(session, request, record, stop),
    explain: problemOf,
  })
  const attempt = record.attempt ? await workspace : undefined
  if (attempt) record.stored = await readStored(attempt.observer)
  // A workspace that came too late, or was used before, is not this run's to keep.
  else void workspace.then((late) => late.release?.()).catch(() => {})
  return { record, attempt }
}

function claim({ manifest }: Attempt, used: Set<string>, record: SessionRecord): void {
  const storage = fingerprint([manifest.url, manifest.workspace])
  if (used.has(storage)) throw new Incomplete('the workspace was used before')
  used.add(storage)
  record.storage = storage
  record.attempt = { runId: manifest.runId, worktreeId: manifest.worktreeId }
}

/** Checks that the right build answered, and then follows the page. */
function stepsOn(session: Session, request: SessionRequest, record: SessionRecord, stop: AbortSignal): Steps<Action, Failure> | { problem: Problem } {
  const { pin } = request
  record.build = session.build
  record.browser = session.browser
  pin.build ??= session.build
  if (fingerprint(pin.build) !== fingerprint(session.build)) return { problem: { status: 'mismatch' } }
  const performed: Action[] = []
  return {
    next: () => choose(request, record, stop),
    async perform(action) {
      const outcome = await session.perform(action)
      if (session.blocked.size > 0) throw new Mismatch('the page tried to reach another origin')
      return outcome
    },
    async check(action, outcome) {
      if (outcome === 'performed') performed.push(action)
      if (outcome === 'unavailable' || action.kind !== 'reload') return { checked: [] }
      const { assertion, failure } = judge(performed, await session.inspect())
      return { checked: [assertion], ...(failure && { failure }) }
    },
  }
}

/** The next action, or null when there is none. A planner may be a model, so its answer is validated. */
async function choose({ next }: SessionRequest, record: SessionRecord, stop: AbortSignal): Promise<Action | null> {
  let planned: unknown
  try {
    planned = await next({ step: record.actions.length, actions: structuredClone(record.actions) }, stop)
  } catch {
    throw new Incomplete('the planner gave no answer')
  }
  const parsed = actionSchema.nullable().safeParse(planned)
  if (!parsed.success) throw new Incomplete('the planner chose something outside the action space')
  return parsed.data
}

function problemOf(error: unknown): Problem {
  const reason = describeError(error)
  // A page that does not get where it should may be broken, or only slow. Nobody knows until it is repeated.
  const isPage = error instanceof Mismatch || (error instanceof Error && error.name === 'TimeoutError')
  return { status: isPage ? 'unconfirmed' : 'infrastructure_error', reason }
}

/** A fingerprint of everything the API reports for the fixture, or null when it cannot be read. */
export const readStored = (observer: Observer): Promise<string | null> => observer.fixture().then(fingerprint, () => null)
