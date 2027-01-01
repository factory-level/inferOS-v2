/** Turns one failed trial into a short, frozen case that anyone can replay. No planner takes part. */
import {
  ASSERTION_VERSION, caseSchema, fixtureFingerprint, manifestSchema, provenRunSchema, signatureOf, symptomOf,
  type Action, type Build, type Client, type Failure, type Fixture, type Manifest, type ProvenRun, type TrialCase, type TrialDriver,
} from './contract.ts'
import * as shared from './proof.ts'
import { followList, runSession, type Problem, type SessionRecord } from './session.ts'
import type { TrialResult } from './trials.ts'

export type Unanswered = shared.Unanswered
export type Replay = shared.Replay<SessionRecord>
export type Proof = shared.Proof<SessionRecord>

interface ReplayOptions extends shared.ReplayLimits { driver: TrialDriver }

/** What stays the same in every replay of one failure. */
interface Setting {
  client: Client
  fixture: Fixture
  failure: Failure
  maxMs: number
  candidate: Build
  base: Build
}

export type Reduction = shared.Reduction<TrialCase, SessionRecord>

const reducer = shared.createReducer<Action, Failure, Problem, SessionRecord, Setting, ReplayOptions, TrialCase>({
  run: ({ fixture, ...builds }, { driver }, { actions, build, ...request }) =>
    runSession({ ...request, driver, fixture, build: builds[build], planner: followList(actions) }),
  // A simulation must not confirm what a browser showed, or the other way round.
  isComparable: ({ identity }, { client }) => identity === null || identity.client.kind === client.kind,
  signatureOf,
  read: (source) => caseSchema.parse(source),
  contradiction(found) {
    if (fixtureFingerprint(found.fixture) !== found.fixtureFingerprint) return 'the fixture does not match its fingerprint'
    return signatureOf(found.failure) === found.signature ? undefined : 'the failure does not match its signature'
  },
})
export const { digestOf, openCase } = reducer

export interface ReduceOptions extends ReplayOptions {
  manifest: Manifest
  trial: TrialResult
  /** Other trials with the same symptom. Their evidence belongs to the same case. */
  alsoSeenIn?: readonly string[]
  /** How many replays the search for a shorter sequence may use. */
  maxReplays?: number
}

export async function reduceTrial({ trial, alsoSeenIn = [], maxReplays = 200, ...options }: ReduceOptions): Promise<Reduction> {
  const manifest = manifestSchema.parse(options.manifest)
  const { runId, identity, budget: { maxMs } } = trial
  if (identity === null) throw new Error('only a failed trial can be reduced')
  const { caseId, linearId, slackThread, candidate, base, fixture, agentUnderTest } = manifest
  const { client } = identity
  // What the trial used is not fresh any more.
  const used = new Set([`context:${identity.contextId}`, `storage:${identity.storageId}`])
  return reducer.reduce(trial, {
    options, used, maxReplays, confirmFirst: true,
    settingFor: (failure) => ({ candidate, base, fixture, client, failure, maxMs }),
  }, (proved, runs) => ({
    ...proved, schema: 'trial-case/v1', caseId, linearId, slackThread, candidate, base, fixture, agentUnderTest, maxMs,
    fixtureFingerprint: fixtureFingerprint(fixture), client, browserProof: client.kind === 'chromium',
    trialIds: [...new Set([runId, ...alsoSeenIn])], assertionVersion: ASSERTION_VERSION, symptom: symptomOf(proved.failure),
    runs: runs.map((replay, index) => toProvenRun(replay, index === 2 ? 'control' : 'candidate')),
    rerun: 'node inferOS/apps/trial-replay/cli.ts replay <this file> --digest <the digest frozen with it>',
  }))
}

function toProvenRun({ record, status, signature }: Replay, purpose: ProvenRun['purpose']): ProvenRun {
  const { runId, identity } = record
  return provenRunSchema.parse({
    runId, purpose, build: identity?.build, contextId: identity?.contextId, storageId: identity?.storageId, status, signature,
  })
}

/** Runs the frozen sequence three times from fresh states, on the builds that the case names. */
export const replayCase = (source: TrialCase, options: ReplayOptions): Promise<Proof> =>
  reducer.reproduce(source, source, options)

export interface Comparison {
  /** Never counts as a reproduction: it runs on another revision on purpose. */
  purpose: 'comparison'
  caseDigest: string
  assertionVersion: string
  fixtureFingerprint: string
  runId: string
  build: Build
  status: Replay['status']
  signature: string | null
}

/** Runs the frozen steps and assertions on some other build, such as a repair. */
export const compareCase = (source: TrialCase, build: Build, options: ReplayOptions): Promise<Comparison> =>
  reducer.compare(source, { ...source, candidate: build }, options,
    ({ record: { runId }, status, signature }) => ({ runId, build, status, signature }))

export type Objection = 'changed_case' | 'changed_expectation' | 'changed_fixture' | 'unrelated_revision' | 'stale_result' | 'not_passed'

/**
 * Whether a comparison shows that `repaired` fixes the case. An empty list means yes. `digest` is the one
 * frozen before the repair, and `seen` holds the run IDs of results that were used already.
 */
export function objectionsTo(
  result: Comparison, { source, digest, repaired, seen }: { source: TrialCase; digest: string; repaired: Build; seen: ReadonlySet<string> },
): Objection[] {
  const objections: Objection[] = []
  if (digestOf(source) !== digest) objections.push('changed_case')
  if (result.assertionVersion !== ASSERTION_VERSION) objections.push('changed_expectation')
  if (result.fixtureFingerprint !== fixtureFingerprint(source.fixture)) objections.push('changed_fixture')
  if (result.build.revision !== repaired.revision || result.build.fingerprint !== repaired.fingerprint) objections.push('unrelated_revision')
  if (result.caseDigest !== digest || seen.has(result.runId)) objections.push('stale_result')
  if (result.status !== 'passed') objections.push('not_passed')
  return objections
}
