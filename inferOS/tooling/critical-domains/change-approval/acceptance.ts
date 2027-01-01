/**
 * The acceptance test for each requirement in docs/requirements/change-approval.json. Expected answers
 * are written out by hand. Import only types from the code under test.
 */
import assert from 'node:assert/strict'
import type { Current, Decision, Refusal, Scope } from '../../../domains/change-approval/index.ts'
import type { AcceptanceTests } from '../../acceptance/check.ts'
import type { ApprovalSession } from './contract.ts'

const REVIEWED: Scope = {
  repository: 'fork/app', pullRequest: 12, action: 'merge', baseBranch: 'main',
  base: 'b1', head: 'h1', diffDigest: 'd1', policyDigest: 'p1',
}
const REQUEST = { id: 'op-12', scope: REVIEWED }
const APPROVED: Decision = {
  verdict: 'approve-once', scope: REVIEWED, signer: 'person', actor: 'human', decidedAt: '2027-01-01T08:00:00Z', reason: 'read it',
}
const READY: Current = {
  scope: REVIEWED, authority: 'active', requiredChecks: { build: 'passed' }, consumption: 'unused',
}

interface Situation {
  decision?: Partial<Decision>
  current?: Partial<Current>
}

function expectRefusals({ decide }: ApprovalSession, situations: readonly [Refusal, Situation][]): void {
  for (const [reason, { decision = {}, current = {} }] of situations) {
    assert.deepEqual(
      decide(REQUEST, { ...APPROVED, ...decision }, { ...READY, ...current }), { release: false, reason })
  }
}

export const approvalTests: AcceptanceTests<ApprovalSession> = {
  'APPROVAL-001': async ({ decide }) => {
    assert.deepEqual(decide(REQUEST, APPROVED, READY), { release: true, operationId: 'op-12' })
  },

  'APPROVAL-002': async (session) => {
    assert.deepEqual(session.decide(REQUEST, undefined, READY), { release: false, reason: 'no-decision' })
    expectRefusals(session, [
      ['not-human', { decision: { actor: 'agent' } }],
      ['not-human', { decision: { actor: 'unknown' } }],
      ['signer-unregistered', { current: { authority: 'unregistered' } }],
      ['authority-revoked', { current: { authority: 'revoked' } }],
    ])
  },

  'APPROVAL-003': async (session) => expectRefusals(session, [
    ['rejected', { decision: { verdict: 'reject' } }],
    ['changes-requested', { decision: { verdict: 'request-changes' } }],
  ]),

  'APPROVAL-004': async (session) => {
    const differences: [Refusal, Partial<Scope>][] = [
      ['wrong-action', { action: 'deploy' }],
      ['wrong-target', { repository: 'fork/other' }],
      ['wrong-target', { pullRequest: 13 }],
      ['wrong-target', { baseBranch: 'release' }],
      ['head-changed', { head: 'h2' }],
      ['base-changed', { base: 'b2' }],
      ['diff-changed', { diffDigest: 'd2' }],
      ['policy-changed', { policyDigest: 'p2' }],
    ]
    for (const [reason, difference] of differences) {
      const other = { ...REVIEWED, ...difference }
      expectRefusals(session, [[reason, { current: { scope: other } }], [reason, { decision: { scope: other } }]])
    }
  },

  'APPROVAL-005': async (session) => expectRefusals(session, [
    ['check-failed', { current: { requiredChecks: { build: 'passed', lint: 'failed' } } }],
    ['check-pending', { current: { requiredChecks: { build: 'passed', lint: 'pending' } } }],
    ['check-missing', { current: { requiredChecks: { build: 'passed', lint: 'missing' } } }],
    ['check-missing', { current: { requiredChecks: {} } }],
  ]),

  'APPROVAL-006': async (session) => expectRefusals(session, [
    ['already-consumed', { current: { consumption: 'completed' } }],
    ['outcome-uncertain', { current: { consumption: 'claimed' } }],
  ]),

  'APPROVAL-007': async (session) => expectRefusals(session, [
    ['state-unavailable', { current: { scope: undefined } }],
    ['state-unavailable', { current: { consumption: 'unknown' } }],
    ['authority-unknown', { current: { authority: 'unknown' } }],
  ]),
}
