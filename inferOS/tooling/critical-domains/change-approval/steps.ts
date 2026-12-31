/**
 * Random evidence with known faults. The right answer is worked out from the faults that were put in,
 * and never by reading the evidence. Imports only types from the real code.
 */
import assert from 'node:assert/strict'
import * as fc from 'fast-check'
import type { CheckStatus, Current, Decision, Refusal, Scope } from '../../../domains/change-approval/index.ts'
import { findCounterexample } from '../../test-the-tests/search.ts'
import { answer, VALID, type ApprovalSession, type Evidence } from './contract.ts'

/** One question to the rule. It keeps nothing, so no step depends on the one before. */
export interface Step {
  state: 'read' | 'unreadable'
  consumption: Current['consumption']
  decided: 'yes' | 'no' | 'no-time' | 'no-reason'
  authority: Current['authority']
  actor: Decision['actor']
  signer: 'named' | 'blank'
  verdict: Decision['verdict']
  checks: CheckStatus[]
  /** One value that is another one in one place. */
  differs?: { part: keyof Scope; where: 'request' | 'decision' | 'current' } | undefined
  /** One identifier that is blank wherever it appears. */
  blank?: 'id' | Exclude<keyof Scope, 'pullRequest'> | undefined
}

const BLANK = ' '
const OTHER: Scope = {
  repository: 'other/repo', pullRequest: 70, action: 'deploy', baseBranch: 'release',
  base: 'base-9', head: 'head-9', diffDigest: 'diff-9', policyDigest: 'policy-9',
}
const DIFFERENCES: Record<keyof Scope, Refusal> = {
  action: 'wrong-action', repository: 'wrong-target', pullRequest: 'wrong-target', baseBranch: 'wrong-target',
  head: 'head-changed', base: 'base-changed', diffDigest: 'diff-changed', policyDigest: 'policy-changed',
}

/** Mostly the value that is right, so that most steps have one fault or none. */
const mostly = <const Value>(right: Value, ...wrong: Value[]) => fc.oneof(
  { weight: 12, arbitrary: fc.constant(right) }, { weight: 1, arbitrary: fc.constantFrom(...wrong) })
const sometimes = <Value>(arbitrary: fc.Arbitrary<Value>) => fc.option(arbitrary, { nil: undefined, freq: 2 })

const TEXT_PARTS = ['action', 'repository', 'baseBranch', 'head', 'base', 'diffDigest', 'policyDigest'] as const

const step: fc.Arbitrary<Step> = fc.record({
  state: mostly<Step['state']>('read', 'unreadable'),
  consumption: mostly<Step['consumption']>('unused', 'claimed', 'completed', 'unknown'),
  decided: mostly<Step['decided']>('yes', 'no', 'no-time', 'no-reason'),
  authority: mostly<Step['authority']>('active', 'revoked', 'unregistered', 'unknown'),
  actor: mostly<Step['actor']>('human', 'agent', 'unknown'),
  signer: mostly<Step['signer']>('named', 'blank'),
  verdict: mostly<Step['verdict']>('approve-once', 'request-changes', 'reject'),
  checks: fc.oneof(
    { weight: 3, arbitrary: fc.array(fc.constant<CheckStatus>('passed'), { minLength: 1, maxLength: 3 }) },
    { weight: 1, arbitrary: fc.array(fc.constantFrom<CheckStatus[]>('passed', 'failed', 'pending', 'missing'), { maxLength: 3 }) }),
  differs: sometimes(fc.record({
    part: fc.constantFrom(...TEXT_PARTS, 'pullRequest' as const),
    where: fc.constantFrom('request' as const, 'decision' as const, 'current' as const),
  }, { noNullPrototype: true })),
  blank: fc.oneof(
    { weight: 6, arbitrary: fc.constant(undefined) }, { weight: 1, arbitrary: fc.constantFrom('id' as const, ...TEXT_PARTS) }),
}, { noNullPrototype: true })

function build({ differs, blank, checks, decided, state, authority, consumption, actor, signer, verdict }: Step): Evidence {
  const { request, decision } = VALID
  const scopeIn = (place: string): Scope => ({
    ...request.scope,
    ...(differs?.where === place && { [differs.part]: OTHER[differs.part] }),
    ...(blank !== undefined && blank !== 'id' && { [blank]: BLANK }),
  })
  return {
    request: { id: blank === 'id' ? BLANK : request.id, scope: scopeIn('request') },
    decision: decided === 'no' ? undefined : {
      scope: scopeIn('decision'), verdict, actor,
      signer: signer === 'blank' ? BLANK : decision.signer,
      decidedAt: decided === 'no-time' ? BLANK : decision.decidedAt,
      reason: decided === 'no-reason' ? BLANK : decision.reason,
    },
    current: {
      scope: state === 'read' ? scopeIn('current') : undefined, authority, consumption,
      requiredChecks: Object.fromEntries(checks.map((status, index) => [`check-${index}`, status])),
    },
  }
}

/** The faults that were put in, in the order in which the rule has to name them. */
function faultsIn({ state, consumption, decided, authority, actor, signer, verdict, differs, blank, checks }: Step): Refusal[] {
  const faults: [present: boolean, reason: Refusal][] = [
    [state === 'unreadable' || consumption === 'unknown' || blank !== undefined, 'state-unavailable'],
    [decided !== 'yes', 'no-decision'],
    [authority === 'unregistered', 'signer-unregistered'],
    [actor !== 'human' || signer === 'blank', 'not-human'],
    [authority === 'revoked', 'authority-revoked'],
    [authority === 'unknown', 'authority-unknown'],
    [verdict === 'request-changes', 'changes-requested'],
    [verdict === 'reject', 'rejected'],
    ...(differs === undefined ? [] : [[true, DIFFERENCES[differs.part]] satisfies [boolean, Refusal]]),
    [checks.includes('failed'), 'check-failed'],
    [checks.includes('pending'), 'check-pending'],
    [checks.includes('missing') || checks.length === 0, 'check-missing'],
    [consumption === 'completed', 'already-consumed'],
    [consumption === 'claimed', 'outcome-uncertain'],
  ]
  return faults.filter(([present]) => present).map(([, reason]) => reason)
}

/** Whatever the evidence, the answer names the first fault, or releases when there is none. */
export const namesTheFirstFault = (open: () => ApprovalSession) =>
  fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 12, size: 'max' }), (steps) => runSteps(open, steps))

export const search = (open: () => ApprovalSession, seed?: number) => findCounterexample(namesTheFirstFault(open), seed)

/** Throws if any answer is wrong. */
export async function runSteps(open: () => ApprovalSession, steps: readonly Step[]): Promise<void> {
  const session = open()
  try {
    for (const each of steps) {
      const [reason] = faultsIn(each)
      const right = reason === undefined ? { release: true, operationId: VALID.request.id } : { release: false, reason }
      assert.deepEqual(answer(session, build(each)), right)
    }
  } finally {
    session.close()
  }
}
