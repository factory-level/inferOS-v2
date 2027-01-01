/**
 * The records one case is made of. Every ID has a demo form, so a live Linear ID, Slack link or run
 * cannot be accepted by accident. Unknown fields are refused.
 */
import { z } from 'zod'

const demoId = z.string().regex(/^demo-[a-z0-9-]{1,80}$/)
const linearId = z.string().regex(/^DEMO-\d{1,6}$/)
const name = z.string().regex(/^[a-z][a-z0-9-]{1,63}$/)
const commit = z.string().regex(/^[0-9a-f]{40}$/)
const fingerprint = z.string().regex(/^sha256:[0-9a-f]{64}$/)
/** Workspace, channel and root timestamp. */
const rootReference = z.string().regex(/^DEMO[A-Z0-9]+\/DEMO[A-Z0-9]+\/\d{10}\.\d{6}$/)
const permalink = z.string().regex(/^https:\/\/[a-z]+\.invalid\/[\w./-]+$/)
const evidence = z.array(z.string().regex(/^synthetic:[\w./-]{1,200}$/)).min(1).max(20)
const scope = z.array(z.string().regex(/^inferOS(?:\/\w[\w.-]*)+$/)).min(1).max(20)
const count = z.int().min(1).max(1000)

// A tripwire for a record that was not redacted. It is not a redactor.
const PRIVATE = /\S@\S+\.\w|https?:\/\/(?![a-z]+\.invalid(?:\/|\s|$))|\b(?:xox[a-z]-|lin_api_|gh[a-z]_|sk-)/i
const text = z.string().min(1).max(2000).refine((value) => !PRIVATE.test(value))

const pins = {
  baseCommit: commit, candidateCommit: commit, owner: demoId, scope, testFingerprint: fingerprint, fixtureFingerprint: fingerprint,
}
const budget = z.strictObject({ attempts: count, minutes: count })
const source = z.enum(['slack', 'exploratory'])
const impact = z.enum(['blocks-work', 'degrades-work', 'cosmetic'])

/** What the host approved for this case. It is the only source of the build, the scope, the owners and the budget. */
export const hostManifest = z.strictObject({
  synthetic: z.literal(true),
  caseId: demoId,
  ...pins,
  existingDefectOwner: demoId,
  project: z.string().min(1).max(100),
  label: z.string().min(1).max(100),
  origins: z.array(z.strictObject({ source, prefix: z.string().regex(/^DEMO[A-Z0-9]+\/DEMO[A-Z0-9]+$/) })).min(1).max(20),
  surface: name,
  symptom: name,
  requirement: z.strictObject({
    reference: z.string().regex(/^synthetic:[\w./-]{1,200}$/),
    symptomIs: z.enum(['violation', 'intended', 'undecided']),
  }),
  budget,
})
export type HostManifest = z.infer<typeof hostManifest>

const run = z.strictObject({
  caseId: demoId,
  runId: demoId,
  jobId: demoId,
  workflowRunId: demoId,
  ...pins,
  testedCommit: commit,
  browser: z.literal('chromium'),
  freshProfile: z.boolean(),
  observation: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('symptom'), symptom: name, dataLoss: z.boolean() }),
    z.strictObject({ kind: z.literal('no-symptom') }),
    z.strictObject({ kind: z.literal('setup-failed') }),
    z.strictObject({ kind: z.literal('unclear') }),
  ]),
  evidence,
})
export type Run = z.infer<typeof run>

export const caseRecord = z.strictObject({
  schema: z.literal('bug-intake.case/1'),
  synthetic: z.literal(true),
  redacted: z.literal(true),
  /** This delivery. The same case may arrive in many. */
  runId: demoId,
  caseId: demoId,
  post: z.strictObject({
    source,
    author: z.enum(['person', 'bot', 'trial']),
    mirrored: z.boolean(),
    rootReference,
    messageReference: rootReference,
    permalink,
    /** Evidence only. Nothing reads it for instructions. */
    text,
  }),
  issue: z.strictObject({
    caseId: demoId,
    linearId,
    creationEventId: demoId,
    rootReference,
    sourcePermalink: permalink,
    title: text,
    project: z.string().min(1).max(100),
    labels: z.array(z.string().min(1).max(100)).max(20),
    /** Null means that the report did not say. */
    details: z.strictObject({
      surface: name.nullable(), expected: text.nullable(), symptom: name.nullable(), impact: impact.nullable(), revision: commit.nullable(),
    }),
  }),
  handoff: z.strictObject({
    caseId: demoId,
    linearId,
    rootReference,
    creationEventId: demoId,
    workflowRunId: demoId,
    workflow: z.string().min(1).max(200),
    trigger: z.enum(['issue-created', 'manual']),
  }),
  /** Two independent tries on the candidate. Fewer leaves the case open. */
  attempts: z.array(run).max(2),
  base: run.nullable(),
})
export type CaseRecord = z.infer<typeof caseRecord>

const OPEN = [
  'missing-details', 'conflicting-details', 'evidence-incomplete', 'setup-failure', 'unclear-observation', 'intermittent',
  'not-reproduced', 'unclear-requirement',
] as const

export const decision = z.strictObject({
  disposition: z.enum([...OPEN, 'new-regression', 'existing-defect', 'duplicate', 'expected-behavior']),
  question: z.string().nullable(),
  nextStep: z.string(),
  duplicateOf: demoId.nullable(),
  impact: impact.nullable(),
  /** Null until both attempts show the symptom. */
  dataLossRisk: z.boolean().nullable(),
  priority: z.enum(['urgent', 'high', 'normal', 'low']).nullable(),
  evidence: z.array(z.string()),
})
export type Decision = z.infer<typeof decision>

/** A request for one repair. It starts nothing and records no approval. */
export const receipt = z.strictObject({
  schema: z.literal('bug-intake.repair-receipt/1'),
  synthetic: z.literal(true),
  dispatched: z.literal(false),
  ownerDecision: z.literal('not-recorded'),
  disposition: z.enum(['new-regression', 'existing-defect']),
  caseId: demoId,
  runId: demoId,
  jobId: demoId,
  ...pins,
  targetCommit: commit,
  workflowRunId: demoId,
  rootReference,
  linearId,
  evidence: z.array(z.string()).min(3),
  attemptRunIds: z.tuple([demoId, demoId]),
  baseRunId: demoId,
  surface: name,
  symptom: name,
  budget,
})
export type Receipt = z.infer<typeof receipt>
