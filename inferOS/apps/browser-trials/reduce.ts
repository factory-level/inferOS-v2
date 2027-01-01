/** Turns a failed trial into a short, frozen case that anyone can replay. No planner takes part. */
import * as shared from '../trial-replay/proof.ts'
import {
  caseSchema, couldFail, signatureOf, type Action, type Build, type Failure, type FaultName, type TrialCase,
} from './contract.ts'
import type { Driver } from './driver.ts'
import { followList, runSession, type Problem, type Provision, type SessionRecord } from './session.ts'
import type { TrialsReport, TrialResult } from './trials.ts'

export interface ReplayOptions extends shared.ReplayLimits {
  provision: Provision
  driver: Driver
}

export type Replay = shared.Replay<SessionRecord>
type SharedProof = shared.Proof<SessionRecord>
export interface Proof { verdict: SharedProof['status']; replays: Replay[] }

/** A build to replay on. The first answer fills in `pin` when the build is not known yet. */
interface Target { pin: { build?: Build }; fault: FaultName }

interface Setting { failure: Pick<Failure, 'assertion'>; maxMs: number; candidate: Target; base: Target }

const reducer = shared.createReducer<Action, Failure, Problem, SessionRecord, Setting, ReplayOptions, TrialCase>({
  async run(targets, { provision, driver }, { actions, build, ...request }) {
    const { record, attempt } = await runSession({ ...request, ...targets[build], provision, driver, build, next: followList(actions) })
    await attempt?.release?.().catch(() => {})
    return record
  },
  signatureOf,
  read(source) {
    const parsed = caseSchema.safeParse(source)
    if (!parsed.success) throw new Error('the case, its fixture or its assertions are not the ones this version knows')
    return parsed.data
  },
  contradiction: ({ failure, signature }) => signatureOf(failure) === signature ? undefined : 'the failure does not match its signature',
})
export const { digestOf, openCase } = reducer

export type Reduction = shared.Reduction<TrialCase, SessionRecord>
  /** One build gave different answers, which is not a regression between two. */
  | { status: 'same_build'; reason: null; replays: number; runs: Replay[] }

/** Costs one attempt for each shortening it tries, at most `maxShrinkRuns`, and three for the proof. */
export async function reduceTrial(
  { report, trial, maxShrinkRuns, ...options }: ReplayOptions & { report: TrialsReport; trial: TrialResult; maxShrinkRuns: number },
): Promise<Reduction> {
  const proofRuns: Replay[] = []
  const reduction = await reducer.reduce(trial, {
    options, used: new Set(report.trials.flatMap(({ storage }) => storage ?? [])), maxReplays: maxShrinkRuns,
    // Every attempt uses up a seeded workspace, so only the short sequence is proved.
    confirmFirst: false, couldFail: ({ assertion }, actions) => couldFail(assertion, actions),
    settingFor: (failure) => ({
      failure, maxMs: trial.maxMs,
      candidate: { pin: trial.build ? { build: trial.build } : {}, fault: report.simulatedFault }, base: { pin: {}, fault: 'none' },
    }),
  }, (proved, runs) => {
    proofRuns.push(...runs)
    return { ...proved, ...originOf(report, trial, proved.signature, runs[2].record.build), runs: runs.map(toProvenRun) }
  })
  const isOneBuild = reduction.status === 'frozen' && reduction.case.classification === 'regression'
    && report.simulatedFault === 'none' && reduction.case.base.commit === reduction.case.candidate.commit
  return isOneBuild ? { status: 'same_build', reason: null, replays: reduction.replays, runs: proofRuns } : reduction
}

/** What a case takes from the report it came from. */
function originOf(
  { caseId, linearId, slackThread, agentUnderTest, surface, simulatedFault, fixtureFingerprint, mapVersion, assertionVersion, findings }: TrialsReport,
  { build, browser, role, maxMs, runId }: TrialResult, signature: string, base: Build | null,
) {
  // One running Workshop has only one revision, so two revisions need manifests.
  const source = base?.commit === build?.commit ? '--fresh' : '--attempts <folder>'
  const fault = simulatedFault === 'none' ? '' : ` --fault ${simulatedFault}`
  return {
    schema: 'browser-trial-case/v1', caseId, linearId, slackThread, agentUnderTest, surface, simulatedFault,
    fixtureFingerprint, mapVersion, assertionVersion, candidate: build, base, browser, role, maxMs,
    trialIds: findings.find((finding) => finding.signature === signature)?.seenIn ?? [runId],
    rerun: `<driver command from docs/browser-trials.md> replay <this file> --digest <digest> ${source}${fault}`,
  }
}

const toProvenRun = ({ record: { runId, storage, build, fault }, status, signature }: Replay) => ({ runId, storage, build, fault, status, signature })

/** Repeats the whole proof on the recorded builds, planting the recorded fault again. */
export async function replayCase(source: TrialCase, options: ReplayOptions): Promise<Proof> {
  const { failure, maxMs, candidate, base, simulatedFault } = source
  const { status, replays } = await reducer.reproduce(source, {
    failure, maxMs, candidate: { pin: { build: candidate }, fault: simulatedFault }, base: { pin: { build: base }, fault: 'none' },
  }, options)
  return { verdict: status, replays }
}

const unpinned = (): Target => ({ pin: {}, fault: 'none' })
/** Runs the frozen steps and assertions on another revision, such as a repair, with no planted fault. */
export const compareCase = (source: TrialCase, options: ReplayOptions) => reducer.compare(
  source, { failure: source.failure, maxMs: source.maxMs, candidate: unpinned(), base: unpinned() }, options,
  (replay) => ({ replay, commit: replay.record.build?.commit ?? null }),
)
export type Comparison = Awaited<ReturnType<typeof compareCase>>

/** Why a comparison does not show that `commit` fixes the case. Empty means that it does. `seen` holds run IDs used before. */
export function objectionsTo(
  { caseDigest, commit, replay }: Comparison, wanted: { digest: string; commit: string; seen: ReadonlySet<string> },
): ('changed_case' | 'unrelated_revision' | 'stale_result' | 'not_passed')[] {
  return [
    ...(caseDigest === wanted.digest ? [] : ['changed_case' as const]),
    ...(commit === wanted.commit ? [] : ['unrelated_revision' as const]),
    ...(wanted.seen.has(replay.record.runId) ? ['stale_result' as const] : []),
    ...(replay.status === 'passed' ? [] : ['not_passed' as const]),
  ]
}
