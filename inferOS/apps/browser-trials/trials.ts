/** Five roles side by side on fresh attempts. Each has its own browser, workspace, budget and way to be cancelled. */
import { ROLES } from '../trial-replay/contract.ts'
import { runSideBySide, tally, totalsOf } from '../trial-replay/runner.ts'
import { MAP_VERSION } from '../workshop-journey/feature-map.ts'
import {
  ASSERTION_VERSION, FIXTURE_FINGERPRINT, infoSchema, signatureOf,
  type CaseInfo, type FaultName, type PlannerInfo, type RecordedAction, type TrialCase,
} from './contract.ts'
import type { Attempt, Driver } from './driver.ts'
import { planFor, type Role } from './roles.ts'
import { followList, newRecord, readStored, runSession, type Next, type Provision, type SessionRecord } from './session.ts'

export interface Trial { role: Role; seed: number; maxActions: number; maxMs: number }
export interface TrialResult extends SessionRecord, Trial {
  planner: PlannerInfo
  /** Whether this workspace was still as the trial left it once every other trial had ended. */
  isolated: boolean | null
}

export interface TrialOptions {
  info: CaseInfo
  surface: TrialCase['surface']
  provision: Provision
  driver: Driver
  /** Planted in the browser of every trial, on purpose. */
  fault?: FaultName
  trials?: readonly Trial[]
  /** Each worker has one Chromium open. */
  workers?: number
  cleanupMs?: number
  /** Chooses the explorer's actions in place of its script. Nothing here starts a model. */
  explorer?: { planner: Extract<PlannerInfo, { kind: 'model' }>; next: Next }
  onAction?: (role: Role, entry: RecordedAction) => void
}

export const defaultTrials = (seed = 1): Trial[] =>
  ROLES.map((role, index) => ({ role, seed: seed + index, maxActions: 12, maxMs: 300_000 }))

export type TrialsReport = Awaited<ReturnType<typeof startTrials>['done']>

export function startTrials(options: TrialOptions) {
  const { provision, driver, surface, fault = 'none', trials = defaultTrials(), workers = 2, cleanupMs = 10_000, explorer, onAction } = options
  const info = infoSchema.parse(options.info)
  if (!Number.isInteger(workers) || workers < 1 || workers > 5) throw new Error('use 1 to 5 workers')
  if (trials.length < 1 || trials.length > 20 || trials.some(({ maxActions, maxMs }) => !(maxActions >= 1 && maxActions <= 50 && maxMs >= 1 && maxMs <= 900_000))) {
    throw new Error('use 1 to 20 trials of at most 50 actions and 15 minutes')
  }
  const startedAt = performance.now()
  const shared = { provision, driver, fault, cleanupMs, used: new Set<string>(), pin: {}, build: 'candidate' as const, strict: false }
  const jobs = trials.map((trial, index) => ({ trial, runId: `${info.caseId}-${trial.role}-${index + 1}` }))
  const attempts = new Map<string, Attempt>()
  const modelFor = (role: Role) => role === 'explorer' ? explorer : undefined
  const describe = (trial: Trial, record: SessionRecord): TrialResult =>
    ({ ...trial, ...record, planner: modelFor(trial.role)?.planner ?? { kind: 'scripted' }, isolated: null })

  const { cancel, done } = runSideBySide(jobs, workers, async ({ trial, runId }, signal) => {
    const { record, attempt } = await runSession({
      ...shared, runId, signal, budget: trial,
      next: modelFor(trial.role)?.next ?? followList(planFor(trial.role, trial.seed, trial.maxActions)),
      onAction: (entry) => onAction?.(trial.role, entry),
    })
    if (attempt) attempts.set(runId, attempt)
    return describe(trial, record)
  }, ({ trial, runId }, isCancelled) => describe(trial, newRecord(runId, fault, isCancelled
    ? { status: 'cancelled' } : { status: 'infrastructure_error', reason: 'no worker was left to run it' })))

  const finish = async () => {
    const results = await done
    // Read again only now, when every other trial has ended.
    await Promise.all(results.map(async (result) => {
      const attempt = attempts.get(result.runId)
      if (!attempt) return
      if (result.stored !== null) result.isolated = await readStored(attempt.observer) === result.stored
      await attempt.release?.().catch(() => {})
    }))
    const { actionsByKind, totals } = totalsOf(results, Math.round(performance.now() - startedAt))
    return {
      schema: 'browser-trial-report/v1' as const, ...info, surface, simulatedFault: fault,
      assertionVersion: ASSERTION_VERSION, fixtureFingerprint: FIXTURE_FINGERPRINT, mapVersion: MAP_VERSION,
      trials: results, findings: findingsIn(results), totals,
      coverage: {
        rolesMissing: ROLES.filter((role) => !results.some((result) => result.role === role && Object.keys(result.checks).length > 0)),
        actions: actionsByKind,
        checks: tally(results.flatMap(({ checks }) => Object.entries(checks).flatMap(([name, count]) => Array.from({ length: count }, () => name)))),
      },
    }
  }

  return {
    runIds: jobs.map(({ runId }) => runId),
    /** Stops one role, running or waiting, and closes its browser. The others carry on. */
    cancel(role: Role) {
      cancel(({ trial }) => trial.role === role)
    },
    done: finish(),
  }
}

/** One finding for each exact failure, with every trial that saw it. A sighting blocks nothing until it is reduced. */
function findingsIn(results: readonly TrialResult[]) {
  const seen = results.flatMap(({ runId, ending }) => ending.status === 'failed' ? [{ runId, failure: ending.failure, signature: signatureOf(ending.failure) }] : [])
  return [...new Set(seen.map(({ signature }) => signature))].map((signature) => {
    const same = seen.filter((each) => each.signature === signature)
    return { signature, failure: same[0]?.failure, seenIn: same.map(({ runId }) => runId), confirmed: false }
  })
}
