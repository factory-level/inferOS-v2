/** What a browser trial may do, what must then be true and what may be written down. See docs/browser-trials.md. */
import { z } from 'zod'
import { fingerprint, plannerSchema, referenceFields, ROLES } from '../trial-replay/contract.ts'
import { FAULTS } from '../workshop-journey/browser.ts'
import { FIXTURE, MAP_VERSION } from '../workshop-journey/feature-map.ts'

export const ASSERTION_VERSION = 'workshop-trial-assertions/v1'
export const ASSERTIONS = ['accept-once-survives-reload', 'dropped-accept-saves-at-most-once', 'nothing-saved-without-accept'] as const
export type AssertionId = (typeof ASSERTIONS)[number]
/** The pinned Journey fixture and the control map it is driven with. */
export const FIXTURE_FINGERPRINT = fingerprint([MAP_VERSION, FIXTURE])

export const actionSchema = z.discriminatedUnion('kind', [
  /** Site visits from 10 to 11 in the Code tab. The only text a trial may type. */
  z.strictObject({ kind: z.literal('edit') }),
  z.strictObject({ kind: z.literal('accept'), via: z.enum(['click', 'keyboard']) }),
  /** Accepts and cuts the connection at once, so the change may or may not have been saved. */
  z.strictObject({ kind: z.literal('accept-and-drop-reply') }),
  /** Reloads the page, then compares it with what the API has stored. */
  z.strictObject({ kind: z.literal('reload') }),
  z.strictObject({ kind: z.literal('reconnect') }),
  z.strictObject({ kind: z.literal('leave-and-return') }),
  z.strictObject({ kind: z.literal('bad-link') }),
])
export type Action = z.infer<typeof actionSchema>

const recordedSchema = z.strictObject({
  action: actionSchema,
  atMs: z.int().min(0),
  /** `unknown` when the trial ended before the step was finished. */
  outcome: z.enum(['performed', 'unavailable', 'unknown']),
})
export type RecordedAction = z.infer<typeof recordedSchema>

const stateSchema = z.strictObject({
  /** What a person sees after the reload. */
  visible: z.strictObject({ value: z.enum(['before', 'after', 'neither']), pending: z.boolean() }),
  /** What the API read says. `writes` counts revisions added since the attempt was opened. */
  persisted: z.strictObject({ value: z.enum(['before', 'after', 'other']), pending: z.boolean(), writes: z.int().min(0) }),
})
export type State = z.infer<typeof stateSchema>
const expectedSchema = z.strictObject({
  visible: stateSchema.shape.visible.partial(), persisted: stateSchema.shape.persisted.partial(),
})
const failureSchema = z.strictObject({ assertion: z.enum(ASSERTIONS), expected: expectedSchema, actual: stateSchema })
export type Failure = z.infer<typeof failureSchema>

/** Works out from the performed actions what a reload must show. It never sees the build or the fault. */
export function judge(performed: readonly Action[], actual: State): { assertion: AssertionId; failure?: Failure } {
  const kinds = new Set(performed.map(({ kind }) => kind))
  let assertion: AssertionId = 'nothing-saved-without-accept'
  let expected: Failure['expected'] = { visible: {}, persisted: { value: 'before', writes: 0 } }
  const saved = { visible: { value: 'after', pending: false }, persisted: { value: 'after', pending: false, writes: 1 } } as const
  if (kinds.has('accept')) {
    assertion = 'accept-once-survives-reload'
    expected = saved
  } else if (kinds.has('accept-and-drop-reply')) {
    assertion = 'dropped-accept-saves-at-most-once'
    if (actual.persisted.writes > 0) expected = saved
  }
  const differs = (want: object, got: Record<string, unknown>) => Object.entries(want).some(([field, value]) => got[field] !== value)
  return differs(expected.visible, actual.visible) || differs(expected.persisted, actual.persisted)
    ? { assertion, failure: { assertion, expected, actual } } : { assertion }
}

/** Without these actions, in this order, the assertion cannot fail on a fresh fixture. */
const NEEDS: Record<AssertionId, readonly Action['kind'][]> = {
  'accept-once-survives-reload': ['edit', 'accept', 'reload'],
  'dropped-accept-saves-at-most-once': ['edit', 'accept-and-drop-reply', 'reload'],
  'nothing-saved-without-accept': ['reload'],
}
export function couldFail(assertion: AssertionId, actions: readonly Action[]): boolean {
  let found = 0
  for (const { kind } of actions) if (kind === NEEDS[assertion][found]) found += 1
  return found === NEEDS[assertion].length
}

/** The exact failure, values included. */
export const signatureOf = (failure: Failure): string => fingerprint([ASSERTION_VERSION, failureSchema.parse(failure)])

const hash = z.string().regex(/^[0-9a-f]{64}$/)
/** Starts with the case ID, which may take up 80 characters. */
const runId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,149}$/)
export const surfaceSchema = z.enum(['workshop', 'stand-in'])

export const buildSchema = z.strictObject({
  /** The run manifest's claim. The Workshop does not report its commit. */
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  /** Read from the running instance: its page and the build ID of its frontend. */
  page: hash,
})
export type Build = z.infer<typeof buildSchema>

export const infoSchema = z.strictObject(referenceFields)
export type CaseInfo = z.infer<typeof infoSchema>

export type PlannerInfo = z.infer<typeof plannerSchema>

export const faultSchema = z.enum(['none', ...FAULTS])
export type FaultName = z.infer<typeof faultSchema>

const provenSchema = z.strictObject({
  runId, storage: hash, build: buildSchema, fault: faultSchema, status: z.enum(['failed', 'passed']), signature: hash.nullable(),
})

export const caseSchema = z.strictObject({
  schema: z.literal('browser-trial-case/v1'),
  ...infoSchema.shape,
  surface: surfaceSchema,
  /** Anything but `none` was planted in the browser on purpose: it shows nothing wrong with the candidate. */
  simulatedFault: faultSchema,
  candidate: buildSchema,
  base: buildSchema,
  fixtureFingerprint: z.literal(FIXTURE_FINGERPRINT),
  mapVersion: z.literal(MAP_VERSION),
  browser: z.string().regex(/^\d+(\.\d+){1,3}$/),
  trialIds: z.array(runId).min(1),
  role: z.enum(ROLES),
  seed: z.int().min(0),
  planner: plannerSchema,
  maxMs: z.int().min(1),
  originalActions: z.array(recordedSchema).min(1),
  actions: z.array(actionSchema).min(1),
  /** False when fresh attempts ran out first. */
  minimal: z.boolean(),
  assertionVersion: z.literal(ASSERTION_VERSION),
  failure: failureSchema,
  signature: hash,
  classification: z.enum(['regression', 'failing_base']),
  /** Two on the candidate, then the control on the base. */
  runs: z.tuple([provenSchema, provenSchema, provenSchema]),
  rerun: z.string().max(500),
})
export type TrialCase = z.infer<typeof caseSchema>
