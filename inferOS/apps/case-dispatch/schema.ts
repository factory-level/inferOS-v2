/**
 * The records one dispatch is made of. Unknown fields are refused. A well-formed record is still only a
 * claim: `verifyOrigin` compares it with an independent read before anything runs.
 */
import { z } from 'zod'
import { DEFAULT_LIMITS } from '../../domains/agent-budget/index.ts'

export const PROJECT = 'InferOS v2'
export const LABEL = 'Bug'
export const CHANNEL = 'C0D1BEG8UDS'
export const WORKFLOW = 'InferOS v2 · Prepare Slack bugs for reproduction'
/** The longest time a host manifest may stay valid. */
export const MAX_WINDOW_MS = 24 * 60 * 60_000

const CREDENTIAL = /\b(?:xox[a-z]-|xapp-|lin_(?:api|oauth)_|gh[a-z]_|github_pat_|sk-|AKIA[A-Z0-9]{12}|eyJ[\w-]+\.)/
const PRIVATE = /\S@\S+\.\w|:\/\/|<[!@#a-z/]|(?<![\w.])\/(?:home|Users|root|tmp|var)\//i
/** A tripwire for text that leaves this process. It knows common shapes only, and does not replace a reader. */
export const isPostable = (text: string) => !CREDENTIAL.test(text) && !PRIVATE.test(text)

/** Short, without spaces or markup, so an ID can go into a thread without mentioning or linking anything. */
const id = z.string().regex(/^[A-Za-z0-9][\w.-]{0,99}$/).refine((value) => !CREDENTIAL.test(value))
const name = z.string().regex(/^[a-z][a-z0-9-]{1,63}$/)
const caseId = z.string().regex(/^case-[a-z0-9-]{1,80}$/)
const linearId = z.string().regex(/^FAC-[1-9]\d{0,6}$/)
const commit = z.string().regex(/^[0-9a-f]{40}$/)
const fingerprint = z.string().regex(/^sha256:[0-9a-f]{64}$/)
const timestamp = z.string().regex(/^\d{10}\.\d{6}$/)
const evidence = z.array(z.string().regex(/^evidence:\/\/[\w-]+(?:[./][\w-]+)*$/).max(200)).min(1).max(20)

const root = z.strictObject({
  workspaceId: z.string().regex(/^T[A-Z0-9]{2,20}$/), channelId: z.literal(CHANNEL), rootTs: timestamp,
})
export type Root = z.infer<typeof root>

const pins = {
  caseId, linearId, root,
  baseCommit: commit, candidateCommit: commit,
  testFingerprint: fingerprint, fixtureFingerprint: fingerprint,
  surface: name, symptom: name,
  /** What the requirement says about the symptom. */
  symptomIs: z.enum(['violation', 'intended', 'undecided']),
  candidateOwner: id, maintenanceOwner: id,
  scope: z.array(z.string().max(200).regex(/^inferOS(?:\/\w[\w.-]*){2,}$/)).min(1).max(20),
  budget: z.strictObject({
    attempts: z.int().min(1).max(DEFAULT_LIMITS.attempts), minutes: z.int().min(1).max(DEFAULT_LIMITS.activeMs / 60_000),
  }),
}

/** What the host allows for one case. It is the only source of builds, scope, owners, budget and operations. */
export const hostManifest = z.strictObject({
  schema: z.literal('case-dispatch.host/1'),
  issuedAt: z.iso.datetime(), expiresAt: z.iso.datetime(),
  /** `enqueue-repair` allows a request for a repair. It does not say that the owner approved one. */
  operations: z.array(z.enum(['reproduce', 'enqueue-repair', 'post-status'])).max(3),
  ...pins,
}).refine((value) => value.baseCommit !== value.candidateCommit, { path: ['candidateCommit'] })
export type HostManifest = z.infer<typeof hostManifest>
export type Operation = HostManifest['operations'][number]

export const dispatchEvent = z.strictObject({
  schema: z.literal('case-dispatch.event/1'),
  deliveryId: id,
  caseId,
  post: z.strictObject({
    ...root.shape,
    messageTs: timestamp,
    author: z.enum(['person', 'bot']),
    mirrored: z.boolean(),
    permalink: z.string().max(200).regex(/^https:\/\/[a-z0-9-]+\.slack\.com\/archives\/[A-Z0-9]+\/p\d{16}$/),
  }),
  issue: z.strictObject({
    linearId, project: z.literal(PROJECT), labels: z.array(z.string().min(1).max(100)).max(20),
    creationEventId: id, sourceRoot: root,
  }),
  /** The receipt of the Linear workflow that the issue's creation started. Null until it exists. */
  handoff: z.strictObject({
    workflow: z.literal(WORKFLOW), workflowRunId: id, trigger: z.literal('issue-created'),
    creationEventId: id, linearId, caseId, sourceRoot: root, commentId: id,
  }).nullable(),
  /** What the reporter wrote. It is checked for size, then dropped. */
  report: z.strictObject({ title: z.string().max(500), text: z.string().max(20_000) }),
})
export type DispatchEvent = z.infer<typeof dispatchEvent>
export type Handoff = NonNullable<DispatchEvent['handoff']>

/** Loose, so that a value other than the expected one is seen as a difference and not as a missing answer. */
const seen = z.string().max(200)
/** What an independent read of Slack and Linear shows. */
export const origin = z.strictObject({
  root: z.strictObject({ workspaceId: seen, channelId: seen, rootTs: seen }), linearId: seen, project: seen,
  /** `Bug` only if the issue has that label. */
  label: seen,
  creationEventId: seen, workflow: seen, trigger: seen, workflowRunId: seen, commentId: seen,
})
export type Origin = z.infer<typeof origin>

const run = z.strictObject({
  runId: id, profileId: id, browser: z.literal('chromium'),
  testedCommit: commit, testFingerprint: fingerprint, fixtureFingerprint: fingerprint,
  observation: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('symptom'), symptom: name }),
    z.strictObject({ kind: z.literal('no-symptom') }),
    z.strictObject({ kind: z.literal('unclear') }),
  ]),
  evidence,
})
export const replay = z.strictObject({ attempts: z.tuple([run, run]), base: run })
export type Replay = z.infer<typeof replay>

/** The answer to a lookup. Anything else, an error included, means that nobody knows. */
export const found = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('found'), reference: id }),
  z.strictObject({ status: z.literal('absent') }),
])
export const sent = z.strictObject({ reference: id })

export const disposition = z.enum([
  'new-regression', 'existing-defect', 'expected-behavior', 'unclear-requirement', 'intermittent', 'not-reproduced', 'unclear-observation',
])
export type Disposition = z.infer<typeof disposition>

export const receipt = z.strictObject({
  schema: z.literal('case-dispatch.receipt/1'),
  /** This module cannot tell whether its effects reached a real service. */
  liveProof: z.literal('not-claimed'),
  ownerDecision: z.literal('not-recorded'),
  outcome: z.enum(['queued', 'duplicate', 'closed', 'open']),
  disposition,
  caseId, linearId, root, creationEventId: id, workflowRunId: id,
  manifestDigest: fingerprint,
  job: z.strictObject({ key: z.string(), reference: id }).nullable(),
  duplicateOf: caseId.nullable(),
  attemptRunIds: z.tuple([id, id]), baseRunId: id, evidence: z.array(z.string()),
  statusReference: id,
})
export type Receipt = z.infer<typeof receipt>

/** What the journal keeps for one case. */
export const caseState = z.strictObject({
  linearId, root: z.string(), workflowRunId: id,
  pinsDigest: z.string(),
  /** Only grows, so new pins do not bring a new allowance. */
  replayStarts: z.int().nonnegative(),
  replay: replay.nullable(),
  jobKey: z.string().nullable(),
  receipt: receipt.nullable(),
})
export type CaseState = z.infer<typeof caseState>
/** One write outside. Without a reference, it was intended and its result is unknown. */
export const intent = z.strictObject({ caseId, reference: id.nullable() })

/** Sent to the repair queue. Every field comes from the pinned manifest or the checked replay. */
export type RepairRequest = Pick<HostManifest,
  'caseId' | 'linearId' | 'surface' | 'symptom' | 'scope' | 'budget' | 'testFingerprint' | 'fixtureFingerprint'> & {
  ownerDecision: 'not-recorded'
  disposition: 'new-regression' | 'existing-defect'
  owner: string
  targetCommit: string
  manifestDigest: string
  evidence: string[]
}
export type ReplayRequest = Pick<HostManifest,
  'caseId' | 'baseCommit' | 'candidateCommit' | 'testFingerprint' | 'fixtureFingerprint' | 'surface' | 'symptom'>
export type ThreadStatus = { root: Root; text: string }

/** One posted result of a repair, for one case, stage and revision. */
export const followUpReceipt = z.strictObject({
  schema: z.literal('case-dispatch.follow-up/1'),
  liveProof: z.literal('not-claimed'),
  ownerDecision: z.literal('not-recorded'),
  caseId, linearId, root, job: id,
  stage: z.enum(['verified', 'needs-review', 'paused', 'closed', 'reopened']),
  candidateCommit: commit,
  /** The merged commit, the repair or, without either, the faulty build. */
  revision: commit,
  /** The evidence run that decided the stage. */
  runId: id,
  statusReference: id,
})
export type FollowUpReceipt = z.infer<typeof followUpReceipt>

/** What the thread shows for one post. */
export const posted = z.strictObject({ root: origin.shape.root, text: z.string().max(40_000) })
