/** Runs one sequence in one fresh session, within its budget, and records what really happened. */
import { createChecker, isBaseline, type AssertionId } from './assertions.ts'
import {
  actionSchema, fixtureFingerprint, identitySchema, observationSchema,
  type Action, type Build, type Failure, type Fixture, type Identity, type Planner, type TrialDriver, type TrialSession,
} from './contract.ts'
import { runSequence, type EndingOf, type RunLimits, type RunRecord, type Scenario } from './runner.ts'

type Phase = 'open' | 'identify' | 'observe' | 'plan' | 'perform'

export type Problem =
  | { status: 'mismatch'; fields: string[] }
  /** Only a code: a driver's own error text could hold anything. */
  | { status: 'infrastructure_error'; code: `${Phase}_failed` | 'baseline_changed' | 'context_reused' | 'no_worker' }
export type Ending = EndingOf<Failure, Problem>

export interface SessionRecord extends RunRecord<Action, Ending> {
  /** Null until the driver has reported a valid one. */
  identity: Identity | null
  checks: Record<AssertionId, number>
}

export interface SessionRequest extends RunLimits<Action> {
  driver: TrialDriver
  runId: string
  build: Build
  fixture: Fixture
  planner: Planner
  /** Contexts and storage that were used before. Shared by every session of a run. */
  used: Set<string>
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
  const record = newRecord(request.runId, { status: 'cancelled' })
  await runSequence(record, request, followFixture(request, record))
  return record
}

/** Opens the fixture, checks what was opened and compares every step with what must be true. */
function followFixture(request: SessionRequest, record: SessionRecord): Scenario<TrialSession, Action, Failure, Problem> {
  const { driver, runId, build, fixture, planner, used } = request
  let phase: Phase = 'open'
  return {
    open: (signal) => driver.open({ runId, build, fixture: structuredClone(fixture), signal }),
    async start(session, signal) {
      phase = 'identify'
      const identity = identitySchema.parse(session.identity)
      record.identity = identity
      const problem = problemWith(identity, request)
      if (problem) return { problem }
      used.add(`context:${identity.contextId}`).add(`storage:${identity.storageId}`)

      const observe = async () => {
        phase = 'observe'
        return observationSchema.parse(await session.observe(signal))
      }
      let observation = await observe()
      if (!isBaseline(fixture, observation)) return { problem: { status: 'infrastructure_error', code: 'baseline_changed' } }
      const checker = createChecker(fixture)
      return {
        async next(step) {
          phase = 'plan'
          const planned = await planner.next({ step, observation: structuredClone(observation) }, signal)
          if (planned === null) return null
          const action = actionSchema.parse(planned)
          if (!isAllowed(fixture, action)) throw new Error('outside the action space')
          return action
        },
        async perform(action) {
          phase = 'perform'
          const outcome = await session.perform(action, signal)
          if (outcome !== 'performed' && outcome !== 'unavailable') throw new Error('not an outcome')
          return outcome
        },
        async check(action, outcome) {
          observation = await observe()
          return outcome === 'performed' ? checker.after(action, observation) : { checked: [] }
        },
      }
    },
    explain: () => ({ status: 'infrastructure_error', code: `${phase}_failed` }),
  }
}

/** Whether another build, fixture or used session answered. */
function problemWith({ build: found, ...identity }: Identity, { build, fixture, used }: SessionRequest): Problem | undefined {
  const fields = [
    ...(found.revision === build.revision ? [] : ['revision']),
    ...(found.fingerprint === build.fingerprint ? [] : ['build']),
    ...(identity.fixtureFingerprint === fixtureFingerprint(fixture) ? [] : ['fixture']),
  ]
  if (fields.length > 0) return { status: 'mismatch', fields }
  const isReused = used.has(`context:${identity.contextId}`) || used.has(`storage:${identity.storageId}`)
  return isReused ? { status: 'infrastructure_error', code: 'context_reused' } : undefined
}

/** Keeps a planner, which may be a model, inside what the fixture offers. */
function isAllowed({ inputs, drafts }: Fixture, action: Action): boolean {
  if (action.kind === 'fill') return inputs[action.field].includes(action.value)
  if (action.kind === 'select-draft') return drafts.some(({ draftId }) => draftId === action.draftId)
  return true
}
