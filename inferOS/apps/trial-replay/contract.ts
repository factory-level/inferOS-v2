/**
 * What a trial may do, what a driver must report and what may be written down. See docs/trial-replay.md.
 * Drivers, planners and saved cases are outside data, so everything they supply is checked against these.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'

export const ROLES = ['directed', 'explorer', 'randomized', 'recovery', 'regression'] as const
export const ASSERTION_VERSION = 'draft-trial-assertions/v1'
export const ASSERTIONS = ['saved-value-survives-reload', 'one-write-per-save', 'refused-after-revocation'] as const

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,79}$/)
const name = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/)
const hash = z.string().regex(/^[0-9a-f]{64}$/)
/** Made-up words. Every text that can reach a report is listed in the fixture. */
const words = z.string().regex(/^[A-Za-z0-9 .,-]{0,80}$/)

const content = z.strictObject({ title: words, body: words })

export const fixtureSchema = z.strictObject({
  name,
  openDraft: id,
  /** What is stored before the first action. Null means the draft does not exist yet. */
  drafts: z.array(z.strictObject({ draftId: id, saved: content.nullable() })).min(1).max(10),
  /** The only texts a trial may type. */
  inputs: z.strictObject({ title: z.array(words).min(2).max(20), body: z.array(words).min(2).max(20) }),
}).refine(({ drafts, openDraft }) => {
  const ids = drafts.map(({ draftId }) => draftId)
  return ids.includes(openDraft) && new Set(ids).size === ids.length
}, 'draft IDs must be unique and include the one that opens')
export type Fixture = z.infer<typeof fixtureSchema>

const via = z.enum(['click', 'keyboard'])
export const actionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('fill'), field: z.enum(['title', 'body']), value: words }),
  z.strictObject({ kind: z.literal('save'), via }),
  /** The button that appears after a lost answer or a refusal. */
  z.strictObject({ kind: z.literal('retry'), via }),
  z.strictObject({ kind: z.literal('select-draft'), draftId: id }),
  /** Reloads the page, which opens the fixture's first draft again. */
  z.strictObject({ kind: z.literal('reload') }),
  /** The next save is carried out, but its answer never arrives. */
  z.strictObject({ kind: z.literal('drop-next-reply') }),
  /** The server stops and starts again on the same storage. */
  z.strictObject({ kind: z.literal('restart') }),
  z.strictObject({ kind: z.literal('revoke') }),
  z.strictObject({ kind: z.literal('grant') }),
])
export type Action = z.infer<typeof actionSchema>

const message = z.enum(['ready', 'edited', 'saved', 'no_answer', 'denied', 'changed_elsewhere', 'invalid', 'load_failed'])
const seenText = z.string().max(100_000)
/** Strict, so that headers, traces or raw responses cannot ride along. */
export const observationSchema = z.strictObject({
  /** What a person sees. */
  screen: z.strictObject({ draftId: id, title: seenText, body: seenText, message }),
  /** Read from storage without going through the page. One entry for each draft in the fixture. */
  persisted: z.record(id, z.strictObject({ title: seenText, body: seenText }).nullable()),
  /** Draft writes committed since the session opened, counted in storage. */
  writes: z.int().min(0),
})
export type Observation = z.infer<typeof observationSchema>

export const buildSchema = z.strictObject({ revision: z.string().regex(/^[0-9a-f]{40}$/), fingerprint: hash })
export type Build = z.infer<typeof buildSchema>

const clientSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('simulated'), driver: name }),
  z.strictObject({ kind: z.literal('chromium'), driver: name, browserVersion: z.string().regex(/^\d+(\.\d+){1,3}$/) }),
])
export type Client = z.infer<typeof clientSchema>

/** What the driver really opened, read back from the running build and never copied from the request. */
export const identitySchema = z.strictObject({
  build: buildSchema,
  fixtureFingerprint: hash,
  /** New for every session. */
  contextId: id,
  storageId: id,
  client: clientSchema,
})
export type Identity = z.infer<typeof identitySchema>

/** Plug in a browser here. Everything returned is validated, and `signal` aborts when the run must stop. */
export interface TrialDriver {
  /** Opens a new browser context on new storage that holds only the fixture. */
  open(request: { runId: string; build: Build; fixture: Fixture; signal: AbortSignal }): Promise<TrialSession>
}

export interface TrialSession {
  identity: unknown
  /** Returns `unavailable`, and does nothing, when the page does not offer this action now. */
  perform(action: Action, signal: AbortSignal): Promise<'performed' | 'unavailable'>
  /** Waits until the page has settled. Must not change anything. */
  observe(signal: AbortSignal): Promise<unknown>
  close(): Promise<void>
}

/** Chooses the next action, or null when finished. What it returns is validated like any outside data. */
export interface Planner {
  next(view: { step: number; observation: Observation }, signal: AbortSignal): Promise<unknown>
}

export const plannerSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('scripted') }),
  z.strictObject({ kind: z.literal('model'), client: z.enum(['codex', 'claude-code']), model: name, effort: name }),
])

const symptom = z.string().regex(/^[a-z-]+:visible=[a-z,]*:persisted=[a-z,]*$/)
const duration = z.int().min(1).max(600_000)

const trialSchema = z.strictObject({
  role: z.enum(ROLES),
  seed: z.int().min(0),
  planner: plannerSchema,
  budget: z.strictObject({ maxActions: z.int().min(1).max(200), maxMs: duration }),
})
export type Trial = z.infer<typeof trialSchema>

/** Where a case comes from. */
export const referenceFields = {
  caseId: id,
  linearId: z.string().regex(/^[A-Z]{2,10}-\d+$/),
  /** Channel and timestamp only. Never the text of the thread. */
  slackThread: z.string().regex(/^[CG][A-Z0-9]{2,20}:\d+\.\d+$/).nullable(),
  /** The agent whose change is being tried. Separate from whoever plans the trial. */
  agentUnderTest: z.strictObject({ model: name, effort: name }).nullable(),
}

// Digests depend on the order of these fields.
const caseFields = {
  caseId: referenceFields.caseId,
  linearId: referenceFields.linearId,
  slackThread: referenceFields.slackThread,
  candidate: buildSchema,
  base: buildSchema,
  fixture: fixtureSchema,
  agentUnderTest: referenceFields.agentUnderTest,
}

const sum = (numbers: readonly number[]) => numbers.reduce((total, next) => total + next, 0)

export const manifestSchema = z.strictObject({
  schema: z.literal('trial-manifest/v1'),
  ...caseFields,
  /** What the original report describes, as `symptomOf` would write it. */
  reportedSymptom: symptom.nullable(),
  trials: z.array(trialSchema).min(1).max(20),
  limits: z.strictObject({
    workers: z.int().min(1).max(5),
    totalActions: z.int().min(1).max(2_000),
    modelCalls: z.int().min(0).max(2_000),
    cleanupMs: duration,
  }),
  /** Sequences that once failed. The regression runner repeats them. */
  pastFailures: z.array(z.array(actionSchema).min(1).max(50)).max(10),
}).superRefine(({ trials, limits }, context) => {
  // Shared out before anything starts, so that one trial cannot use up what another was promised.
  if (sum(trials.map(({ budget }) => budget.maxActions)) > limits.totalActions) {
    context.addIssue({ code: 'custom', message: 'the trials may use more actions than the run allows' })
  }
  // One call for each action, and one more to say that it is finished.
  const calls = trials.filter(({ planner }) => planner.kind === 'model').map(({ budget }) => budget.maxActions + 1)
  if (sum(calls) > limits.modelCalls) {
    context.addIssue({ code: 'custom', message: 'the trials may make more model calls than the run allows' })
  }
})
export type Manifest = z.infer<typeof manifestSchema>

export const recordedActionSchema = z.strictObject({
  action: actionSchema,
  atMs: z.int().min(0),
  /** `unknown` when the run ended before the driver answered: it may or may not have happened. */
  outcome: z.enum(['performed', 'unavailable', 'unknown']),
})
export type RecordedAction = z.infer<typeof recordedActionSchema>

const reportText = z.union([words, z.string().regex(/^\[unlisted text, \d+ characters\]$/)])
const facts = z.strictObject({
  title: reportText.optional(), body: reportText.optional(), writes: z.int().optional(), message: message.optional(),
})
export type Facts = z.infer<typeof facts>

export const failureSchema = z.strictObject({
  assertion: z.enum(ASSERTIONS), draftId: id, expected: facts, visible: facts, persisted: facts,
})
export type Failure = z.infer<typeof failureSchema>

export const provenRunSchema = z.strictObject({
  runId: id,
  purpose: z.enum(['candidate', 'control', 'comparison']),
  build: buildSchema,
  contextId: id,
  storageId: id,
  status: z.enum(['failed', 'passed']),
  signature: hash.nullable(),
})
export type ProvenRun = z.infer<typeof provenRunSchema>

export const caseSchema = z.strictObject({
  schema: z.literal('trial-case/v1'),
  ...caseFields,
  fixtureFingerprint: hash,
  client: clientSchema,
  browserProof: z.boolean(),
  trialIds: z.array(id).min(1),
  planner: plannerSchema,
  seed: z.int().min(0),
  maxMs: duration,
  originalActions: z.array(recordedActionSchema).min(1),
  actions: z.array(actionSchema).min(1),
  /** False when the replay limit was reached first. The case still fails, but may hold needless steps. */
  minimal: z.boolean(),
  assertionVersion: z.literal(ASSERTION_VERSION),
  failure: failureSchema,
  signature: hash,
  symptom,
  classification: z.enum(['regression', 'failing_base']),
  runs: z.array(provenRunSchema).length(3),
  rerun: z.string().max(300),
}).refine(({ browserProof, client }) => browserProof === (client.kind === 'chromium'), 'only Chromium runs are browser proof')
export type TrialCase = z.infer<typeof caseSchema>

export const fingerprint = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** Parsing first puts the fields in one order, whatever order the input had. */
export const fixtureFingerprint = (fixture: Fixture): string => fingerprint(fixtureSchema.parse(fixture))

/** The exact failure, values included. Two runs with the same signature showed the same thing. */
export const signatureOf = (failure: Failure): string => fingerprint([ASSERTION_VERSION, failureSchema.parse(failure)])

/** Which rule broke and in which fields, without the values. Groups findings that are probably one fault. */
export function symptomOf({ assertion, expected, visible, persisted }: Failure): string {
  const wrong = (actual: Facts) =>
    (['title', 'body', 'writes', 'message'] as const)
      .filter((field) => expected[field] !== undefined && actual[field] !== undefined && actual[field] !== expected[field])
  return `${assertion}:visible=${wrong(visible).join(',')}:persisted=${wrong(persisted).join(',')}`
}
