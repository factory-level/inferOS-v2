/** Turns one failed trial into a short, frozen case that anyone can replay. No planner takes part. */
import { randomUUID } from 'node:crypto'
import { shrink } from '../../libs/replay/index.ts'
import {
  ASSERTION_VERSION, caseSchema, fingerprint, fixtureFingerprint, manifestSchema, provenRunSchema, signatureOf, symptomOf,
  type Action, type Build, type Client, type Failure, type Fixture, type Manifest, type ProvenRun, type TrialCase, type TrialDriver,
} from './contract.ts'
import { followList, runSession, type Ending, type SessionRecord } from './session.ts'
import type { TrialResult } from './trials.ts'

/** Why a question stayed open. None of these is a pass. */
export type Unanswered = Exclude<Ending['status'], 'failed' | 'completed'>

export interface Replay {
  record: SessionRecord
  /** `passed` only if the rule that once failed was checked again and held. */
  status: 'failed' | 'passed' | Unanswered
  signature: string | null
}

export type Proof =
  | { status: 'regression' | 'failing_base'; replays: [Replay, Replay, Replay] }
  /** The two candidate runs did not both show the recorded failure. */
  | { status: 'intermittent' | 'not_reproduced'; replays: Replay[] }
  /** The candidate fails as recorded, but the base fails in some other way. */
  | { status: 'control_differs'; replays: Replay[] }
  | { status: 'unavailable'; reason: Unanswered; replays: Replay[] }

interface Sequence {
  fixture: Fixture
  actions: readonly Action[]
  assertion: Failure['assertion']
  maxMs: number
}

interface ReplayOptions {
  driver: TrialDriver
  signal?: AbortSignal
  cleanupMs?: number
}

type Context = Required<ReplayOptions> & { used: Set<string>; clientKind: Client['kind'] }

const contextOf = (client: Client, { driver, signal = new AbortController().signal, cleanupMs = 5_000 }: ReplayOptions): Context =>
  ({ driver, signal, cleanupMs, used: new Set(), clientKind: client.kind })

async function replaySequence(context: Context, { fixture, actions, assertion, maxMs }: Sequence, build: Build, runId: string): Promise<Replay> {
  const record = await runSession({
    ...context, runId, build, fixture, budget: { maxActions: actions.length, maxMs }, planner: followList(actions), strict: true,
  })
  const { ending, identity } = record
  // A simulation must not confirm what a browser showed, or the other way round.
  if (identity && identity.client.kind !== context.clientKind) return { record, status: 'mismatch', signature: null }
  if (ending.status === 'failed') return { record, status: 'failed', signature: signatureOf(ending.failure) }
  const isChecked = record.checks[assertion] > 0
  if (ending.status === 'completed') return { record, status: isChecked ? 'passed' : 'nothing_checked', signature: null }
  return { record, status: ending.status, signature: null }
}

const isAnswer = ({ status }: Replay) => status === 'failed' || status === 'passed'

/** The reason of the first replay that gave no answer. */
function unansweredIn(replays: readonly Replay[]): Unanswered | undefined {
  for (const { status } of replays) if (status !== 'failed' && status !== 'passed') return status
  return undefined
}

/** Twice on the candidate, and only if both agree once on the base. Every run starts fresh. */
async function prove(context: Context, sequence: Sequence, builds: { candidate: Build; base: Build }, signature: string, tag: string): Promise<Proof> {
  const first = await replaySequence(context, sequence, builds.candidate, `${tag}-candidate-1`)
  const second = await replaySequence(context, sequence, builds.candidate, `${tag}-candidate-2`)
  const replays = [first, second]
  const reason = unansweredIn(replays)
  if (reason) return { status: 'unavailable', reason, replays }
  const matching = replays.filter((replay) => replay.signature === signature).length
  if (matching < 2) {
    const isSteady = matching === 0 && first.signature === second.signature
    return { status: isSteady ? 'not_reproduced' : 'intermittent', replays }
  }
  const control = await replaySequence(context, sequence, builds.base, `${tag}-control`)
  const missing = unansweredIn([control])
  if (missing) return { status: 'unavailable', reason: missing, replays: [...replays, control] }
  if (control.status === 'passed') return { status: 'regression', replays: [first, second, control] }
  return control.signature === signature
    ? { status: 'failing_base', replays: [first, second, control] }
    : { status: 'control_differs', replays: [...replays, control] }
}

export type Reduction =
  | { status: 'frozen'; case: TrialCase; digest: string; replays: number }
  /** No case. The trial still holds the sequence that failed once. */
  | { status: Exclude<Proof['status'], 'regression' | 'failing_base'>; reason: Unanswered | null; replays: number; runs: Replay[] }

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
  const { ending, runId, identity } = trial
  if (ending.status !== 'failed' || identity === null) throw new Error('only a failed trial can be reduced')
  const { failure } = ending
  const signature = signatureOf(failure)
  const context = contextOf(identity.client, options)
  // What the trial used is not fresh any more.
  context.used.add(`context:${identity.contextId}`).add(`storage:${identity.storageId}`)
  let replays = 0
  const count = (proof: Proof) => {
    replays += proof.replays.length
    return proof
  }
  const give = (proof: Proof): Reduction => {
    if (proof.status === 'regression' || proof.status === 'failing_base') throw new Error('this proof is complete')
    return { status: proof.status, reason: proof.status === 'unavailable' ? proof.reason : null, replays, runs: proof.replays }
  }

  const original: Sequence = {
    fixture: manifest.fixture, assertion: failure.assertion, maxMs: trial.budget.maxMs,
    // An action that was not offered changed nothing.
    actions: trial.actions.filter(({ outcome }) => outcome === 'performed').map(({ action }) => action),
  }
  const confirmation = count(await prove(context, original, manifest, signature, `${runId}-confirm`))
  if (confirmation.status !== 'regression' && confirmation.status !== 'failing_base') return give(confirmation)

  let searches = 0
  let unanswered: Replay | undefined
  const actions = await shrink(original.actions, async (kept) => {
    // Just confirmed, twice.
    if (kept === original.actions) return true
    if (searches >= maxReplays || unanswered) return false
    searches += 1
    const replay = await replaySequence(context, { ...original, actions: kept }, manifest.candidate, `${runId}-shrink-${searches}`)
    // `blocked` and `nothing_checked` are answers here: the steps left out were needed.
    if (!isAnswer(replay) && replay.status !== 'blocked' && replay.status !== 'nothing_checked') unanswered = replay
    return replay.signature === signature
  })
  replays += searches
  const reason = unanswered && unansweredIn([unanswered])
  if (unanswered && reason) return { status: 'unavailable', reason, replays, runs: [unanswered] }

  const proof = count(await prove(context, { ...original, actions }, manifest, signature, `${runId}-minimized`))
  if (proof.status !== 'regression' && proof.status !== 'failing_base') return give(proof)

  const { caseId, linearId, slackThread, candidate, base, fixture, agentUnderTest } = manifest
  const frozen = caseSchema.parse({
    schema: 'trial-case/v1', caseId, linearId, slackThread, candidate, base, fixture, agentUnderTest,
    fixtureFingerprint: fixtureFingerprint(fixture), client: identity.client, browserProof: identity.client.kind === 'chromium',
    trialIds: [...new Set([runId, ...alsoSeenIn])], planner: trial.planner, seed: trial.seed, maxMs: trial.budget.maxMs,
    originalActions: trial.actions, actions, minimal: searches < maxReplays,
    assertionVersion: ASSERTION_VERSION, failure, signature, symptom: symptomOf(failure), classification: proof.status,
    runs: proof.replays.map((replay, index) => toProvenRun(replay, index === 2 ? 'control' : 'candidate')),
    rerun: 'node inferOS/apps/trial-replay/cli.ts replay <this file> --digest <the digest frozen with it>',
  })
  return { status: 'frozen', case: frozen, digest: digestOf(frozen), replays }
}

function toProvenRun({ record, status, signature }: Replay, purpose: ProvenRun['purpose']): ProvenRun {
  const { runId, identity } = record
  return provenRunSchema.parse({
    runId, purpose, build: identity?.build, contextId: identity?.contextId, storageId: identity?.storageId, status, signature,
  })
}

/** Keep this apart from the case. Whoever changes the case could otherwise change both. */
export const digestOf = (source: TrialCase): string => fingerprint(caseSchema.parse(source))

/** Reads a case and refuses one that is not exactly what was frozen, or that contradicts itself. */
export function openCase(source: unknown, digest: string): TrialCase {
  const found = caseSchema.parse(source)
  if (digestOf(found) !== digest) throw new Error('the case is not the one that was frozen')
  if (fixtureFingerprint(found.fixture) !== found.fixtureFingerprint) throw new Error('the fixture does not match its fingerprint')
  if (signatureOf(found.failure) !== found.signature) throw new Error('the failure does not match its signature')
  return found
}

/** Repeats the whole proof. It reproduces the case when the status equals the case's classification. */
export function replayCase(source: TrialCase, options: ReplayOptions): Promise<Proof> {
  const { actions, fixture, failure: { assertion }, maxMs, signature, caseId } = source
  return prove(contextOf(source.client, options), { actions, fixture, assertion, maxMs }, source, signature, `${caseId}-replay-${randomUUID()}`)
}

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
export async function compareCase(source: TrialCase, build: Build, options: ReplayOptions): Promise<Comparison> {
  const { actions, fixture, failure: { assertion }, maxMs, caseId } = source
  const { status, signature, record } = await replaySequence(
    contextOf(source.client, options), { actions, fixture, assertion, maxMs }, build, `${caseId}-compare-${randomUUID()}`)
  return {
    purpose: 'comparison', caseDigest: digestOf(source), assertionVersion: source.assertionVersion,
    fixtureFingerprint: source.fixtureFingerprint, runId: record.runId, build, status, signature,
  }
}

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
