/** Runs the trials of one case side by side. Each has its own session, budget and way to be cancelled. */
import {
  fixtureFingerprint, manifestSchema, ROLES, signatureOf, symptomOf,
  type Failure, type Manifest, type Planner, type Trial, type TrialDriver,
} from './contract.ts'
import { planFor } from './roles.ts'
import { followList, newRecord, runSession, type SessionRecord } from './session.ts'

export interface TrialResult extends SessionRecord, Trial {}

export interface Finding {
  symptom: string
  assertion: Failure['assertion']
  /** Whether it looks like what the original report describes. */
  matchesReport: boolean
  /** Every trial that saw it, first one first. One finding asks for one repair, however many saw it. */
  evidence: { runId: string; signature: string; failure: Failure; actions: number }[]
  /** One sighting blocks nothing. `reduceTrial` confirms it. */
  confirmed: false
}

export interface TrialsReport {
  schema: 'trial-report/v1'
  caseId: string
  linearId: string
  slackThread: string | null
  candidate: Manifest['candidate']
  fixtureFingerprint: string
  agentUnderTest: Manifest['agentUnderTest']
  /** True only if every trial reported a Chromium session. */
  browserProof: boolean
  simulated: boolean
  trials: TrialResult[]
  findings: Finding[]
  coverage: {
    rolesMissing: (typeof ROLES)[number][]
    checks: SessionRecord['checks']
    actionsByKind: Record<string, number>
  }
  totals: {
    actions: number
    elapsedMs: number
    /** Calls made to model planners, finished or not. Their price is not known here. */
    modelCalls: number
    modelCostUsd: number | null
  }
}

export interface TrialRun {
  runIds: readonly string[]
  /** Stops one trial, running or waiting. The others carry on. */
  cancel(runId: string): void
  done: Promise<TrialsReport>
}

export interface TrialOptions {
  /** Needed for trials whose planner is a model. Nothing here starts a model. */
  modelPlanner?: (trial: Trial) => Planner
}

/** Throws when the manifest is invalid, before anything is opened. */
export function startTrials(source: Manifest, driver: TrialDriver, options: TrialOptions = {}): TrialRun {
  const manifest = manifestSchema.parse(source)
  const jobs = manifest.trials.map((trial, index) => {
    const runId = `${manifest.caseId}-${trial.role}-${index + 1}`
    return { trial, runId, abort: new AbortController(), record: newRecord(runId, { status: 'infrastructure_error', code: 'no_worker' }) }
  })
  const used = new Set<string>()
  const waiting = [...jobs]

  const work = async () => {
    for (let job = waiting.shift(); job; job = waiting.shift()) {
      job.record = await runSession({
        driver, runId: job.runId, build: manifest.candidate, fixture: manifest.fixture, budget: job.trial.budget,
        cleanupMs: manifest.limits.cleanupMs, planner: plannerFor(manifest, job.trial, options), strict: false,
        signal: job.abort.signal, used,
      })
      // The old session may still be taking up room, so this worker does not open another one.
      if (job.record.cleanup === 'failed') return
    }
  }
  const done = (async () => {
    const started = performance.now()
    await Promise.all(Array.from({ length: manifest.limits.workers }, work))
    for (const job of jobs) if (waiting.includes(job) && job.abort.signal.aborted) job.record.ending = { status: 'cancelled' }
    const trials = jobs.map(({ trial, record }) => ({ ...trial, ...record }))
    return summarize(manifest, trials, Math.round(performance.now() - started))
  })()

  return {
    runIds: jobs.map(({ runId }) => runId),
    cancel(runId) {
      const job = jobs.find((entry) => entry.runId === runId)
      if (!job) throw new Error('there is no trial with that run ID')
      job.abort.abort()
    },
    done,
  }
}

function plannerFor(manifest: Manifest, trial: Trial, { modelPlanner }: TrialOptions): Planner {
  if (trial.planner.kind === 'scripted') return followList(planFor(manifest, trial))
  // Falling back to a script would report a model's work that never happened.
  let planner: Planner | undefined
  return {
    async next(view, signal) {
      if (!modelPlanner) throw new Error('no model planner was supplied')
      planner ??= modelPlanner(trial)
      return planner.next(view, signal)
    },
  }
}

function summarize(manifest: Manifest, trials: TrialResult[], elapsedMs: number): TrialsReport {
  const findings = new Map<string, Finding>()
  const actionsByKind: Record<string, number> = {}
  const { checks } = newRecord('', { status: 'completed' })
  for (const { ending, runId, actions, checks: own } of trials) {
    for (const { action, outcome } of actions) {
      if (outcome === 'performed') actionsByKind[action.kind] = (actionsByKind[action.kind] ?? 0) + 1
    }
    checks['saved-value-survives-reload'] += own['saved-value-survives-reload']
    checks['one-write-per-save'] += own['one-write-per-save']
    checks['refused-after-revocation'] += own['refused-after-revocation']
    if (ending.status !== 'failed') continue
    const { failure } = ending
    const symptom = symptomOf(failure)
    const finding = findings.get(symptom) ?? {
      symptom, assertion: failure.assertion, matchesReport: symptom === manifest.reportedSymptom, evidence: [], confirmed: false,
    }
    finding.evidence.push({ runId, signature: signatureOf(failure), failure, actions: actions.length })
    findings.set(symptom, finding)
  }
  const modelTrials = trials.filter(({ planner }) => planner.kind === 'model')
  const modelCalls = modelTrials.reduce((total, { plannerCalls }) => total + plannerCalls, 0)
  const { caseId, linearId, slackThread, candidate, agentUnderTest } = manifest
  return {
    schema: 'trial-report/v1', caseId, linearId, slackThread, candidate, agentUnderTest,
    fixtureFingerprint: fixtureFingerprint(manifest.fixture),
    browserProof: trials.every(({ identity }) => identity?.client.kind === 'chromium'),
    simulated: trials.some(({ identity }) => identity?.client.kind === 'simulated'),
    trials, findings: [...findings.values()],
    coverage: {
      rolesMissing: ROLES.filter((role) => !trials.some((trial) => trial.role === role && trial.actions.length > 0)),
      checks, actionsByKind,
    },
    totals: {
      actions: trials.reduce((total, { actions }) => total + actions.length, 0),
      elapsedMs, modelCalls, modelCostUsd: modelCalls === 0 ? 0 : null,
    },
  }
}
