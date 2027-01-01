/** What the release decision must answer. Expected answers are written out by hand. */
import assert from 'node:assert/strict'
import type { CheckStatus, Current, Decision, decideRelease, Refusal, Release, Request, Scope } from '../../../domains/change-approval/index.ts'
import type { ContractCase } from '../../deep-interfaces/run-contract.ts'

/** The decision under test. It keeps nothing, so there is nothing to close. */
export interface ApprovalSession {
  decide: typeof decideRelease
  close(): void
}

/** Everything the decision is given. */
export interface Evidence {
  request: Request
  decision: Decision | undefined
  current: Current
}

const scope: Scope = {
  repository: 'owner/repo', pullRequest: 7, action: 'merge', baseBranch: 'main',
  base: 'base-1', head: 'head-1', diffDigest: 'diff-1', policyDigest: 'policy-1',
}
const request: Request = { id: 'request-1', scope }
const decision: Decision = {
  verdict: 'approve-once', scope, signer: 'maintainer', actor: 'human',
  decidedAt: '2026-12-31T21:00:00Z', reason: 'The second user is still refused.',
}
const current: Current = {
  scope, authority: 'active', requiredChecks: { lint: 'passed', tests: 'passed' }, consumption: 'unused',
}
/** Evidence that releases. The cases and the property test each change something in it. */
export const VALID = { request, decision, current }

const decided = (change: Partial<Decision>): Evidence => ({ ...VALID, decision: { ...decision, ...change } })
const now = (change: Partial<Current>): Evidence => ({ ...VALID, current: { ...current, ...change } })
const moved = (change: Partial<Scope>): Evidence => now({ scope: { ...scope, ...change } })
const checks = (tests: CheckStatus): Evidence => now({ requiredChecks: { lint: 'passed', tests } })

/** One example for each refusal, wrong in that one way. A new refusal fails to compile here. */
const REFUSALS: Record<Refusal, Evidence> = {
  'state-unavailable': now({ scope: undefined }),
  'no-decision': { ...VALID, decision: undefined },
  'signer-unregistered': now({ authority: 'unregistered' }),
  'not-human': decided({ actor: 'agent' }),
  'authority-revoked': now({ authority: 'revoked' }),
  'authority-unknown': now({ authority: 'unknown' }),
  rejected: decided({ verdict: 'reject' }),
  'changes-requested': decided({ verdict: 'request-changes' }),
  'wrong-action': moved({ action: 'deploy' }),
  'wrong-target': moved({ pullRequest: 8 }),
  'head-changed': moved({ head: 'head-2' }),
  'base-changed': moved({ base: 'base-2' }),
  'diff-changed': moved({ diffDigest: 'diff-2' }),
  'policy-changed': moved({ policyDigest: 'policy-2' }),
  'check-failed': checks('failed'),
  'check-pending': checks('pending'),
  'check-missing': checks('missing'),
  'already-consumed': now({ consumption: 'completed' }),
  'outcome-uncertain': now({ consumption: 'claimed' }),
}

const blankDigest: Scope = { ...scope, diffDigest: '' }

const MORE_REFUSALS: readonly [when: string, evidence: Evidence, reason: Refusal][] = [
  ['nobody could read whether it already ran', now({ consumption: 'unknown' }), 'state-unavailable'],
  ['the request has no ID', { ...VALID, request: { id: '', scope } }, 'state-unavailable'],
  ['three blank digests match each other', {
    request: { ...request, scope: blankDigest }, decision: { ...decision, scope: blankDigest },
    current: { ...current, scope: blankDigest },
  }, 'state-unavailable'],
  ['the decision has no reason', decided({ reason: ' ' }), 'no-decision'],
  ['the decision has no time', decided({ decidedAt: '' }), 'no-decision'],
  ['no verified signature shows that a person decided', decided({ actor: 'unknown' }), 'not-human'],
  ['the signer has no name', decided({ signer: ' ' }), 'not-human'],
  ['the approval names an older head', decided({ scope: { ...scope, head: 'head-0' } }), 'head-changed'],
  ['no check is listed as required', now({ requiredChecks: {} }), 'check-missing'],
  ['the state behind a rejection cannot be read', { ...now({ scope: undefined }), decision: { ...decision, verdict: 'reject' } }, 'state-unavailable'],
  ['an unregistered key claims to reject', { ...now({ authority: 'unregistered' }), decision: { ...decision, actor: 'unknown', verdict: 'reject' } }, 'signer-unregistered'],
  ['a rejected change also has a new head', { ...moved({ head: 'head-2' }), decision: { ...decision, verdict: 'reject' } }, 'rejected'],
  ['checks failed, wait and are missing at once', now({ requiredChecks: { a: 'missing', b: 'pending', c: 'failed' } }), 'check-failed'],
]

export const answer = ({ decide }: ApprovalSession, evidence: Evidence): Release =>
  decide(evidence.request, evidence.decision, evidence.current)

const refuses = (name: string, evidence: Evidence, reason: string): ContractCase<ApprovalSession> => ({
  name,
  run: async (session) => assert.deepEqual(answer(session, evidence), { release: false, reason }),
})

export const approvalContract: ContractCase<ApprovalSession>[] = [
  {
    name: 'a current approval releases the operation under the ID of its request',
    run: async (session) => assert.deepEqual(answer(session, VALID), { release: true, operationId: 'request-1' }),
  },
  ...Object.entries(REFUSALS).map(([reason, evidence]) => refuses(`refuses: ${reason}`, evidence, reason)),
  ...MORE_REFUSALS.map(([when, evidence, reason]) => refuses(`refuses when ${when}`, evidence, reason)),
  {
    name: 'a pushed change is released only after a new decision on the new head',
    async run(session) {
      const pushed = { ...scope, head: 'head-2', diffDigest: 'diff-2' }
      const stale: Evidence = { ...moved(pushed), request: { id: 'request-2', scope: pushed } }
      assert.deepEqual(answer(session, stale), { release: false, reason: 'head-changed' })
      assert.deepEqual(
        answer(session, { ...stale, decision: { ...decision, scope: pushed } }), { release: true, operationId: 'request-2' })
    },
  },
]
