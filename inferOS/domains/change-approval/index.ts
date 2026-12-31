/**
 * Whether one reviewed repository change may go ahead now. Pure rules: the caller gathers the evidence,
 * claims the operation and runs it. See docs/change-approval.md.
 */

/** Exactly what was reviewed. Any difference makes it another change. */
export type Scope = {
  repository: string
  pullRequest: number
  /** The one operation asked for, such as `merge`. */
  action: string
  baseBranch: string
  /** The commit at the tip of the base branch. */
  base: string
  head: string
  /** Identifies the reviewed diff, file modes included. */
  diffDigest: string
  /** Identifies the approval rules that applied. */
  policyDigest: string
}

export type Request = {
  /** The same for the same scope and different for any other. Also names the operation, so it runs once. */
  id: string
  scope: Scope
}

/** What somebody signed, or claims to have. */
export type Decision = {
  verdict: 'approve-once' | 'request-changes' | 'reject'
  scope: Scope
  /** The name that the signing key is registered under. */
  signer: string
  /** `human` only after checking a signature by a registered key that no agent can use. */
  actor: 'human' | 'agent' | 'unknown'
  decidedAt: string
  reason: string
}

export type CheckStatus = 'passed' | 'failed' | 'pending' | 'missing'

/** The state just before the operation. Read it again each time, never from the request. */
export type Current = {
  /** Undefined when any part of it could not be read. */
  scope: Scope | undefined
  /** Whether the key that signed may decide now, by the register on the base branch. */
  authority: 'active' | 'revoked' | 'unregistered' | 'unknown'
  /** Every required check by name. One that never reported is `missing`, not left out. */
  requiredChecks: Readonly<Record<string, CheckStatus>>
  /** `claimed` means that it started and nobody recorded how it ended. */
  consumption: 'unused' | 'claimed' | 'completed' | 'unknown'
}

export type Refusal =
  | 'state-unavailable'
  | 'no-decision'
  | 'signer-unregistered'
  | 'not-human'
  | 'authority-revoked'
  | 'authority-unknown'
  | 'rejected'
  | 'changes-requested'
  | 'wrong-action'
  | 'wrong-target'
  | 'head-changed'
  | 'base-changed'
  | 'diff-changed'
  | 'policy-changed'
  | 'check-failed'
  | 'check-pending'
  | 'check-missing'
  | 'already-consumed'
  | 'outcome-uncertain'

export type Release = { release: true; operationId: string } | { release: false; reason: Refusal }

/** In the order they are checked. */
const SCOPE_REFUSALS: readonly (readonly [part: keyof Scope, reason: Refusal])[] = [
  ['action', 'wrong-action'],
  ['repository', 'wrong-target'],
  ['pullRequest', 'wrong-target'],
  ['baseBranch', 'wrong-target'],
  ['head', 'head-changed'],
  ['base', 'base-changed'],
  ['diffDigest', 'diff-changed'],
  ['policyDigest', 'policy-changed'],
]

/**
 * Releases the requested operation or names the first rule that stops it. The answer is only as good as
 * the evidence passed in, and holds only for that moment.
 */
export function decideRelease(request: Request, decision: Decision | undefined, current: Current): Release {
  const reason = findRefusal(request, decision, current)
  return reason === undefined ? { release: true, operationId: request.id } : { release: false, reason }
}

// Each rule names what it accepts and refuses the rest, so a value nobody expected never releases.
function findRefusal(request: Request, decision: Decision | undefined, current: Current): Refusal | undefined {
  const { scope, authority, consumption } = current
  if (scope === undefined || consumption === 'unknown') return 'state-unavailable'
  // Blank values would match each other without identifying anything.
  if ([request.id, ...Object.values(scope)].some(isBlank)) return 'state-unavailable'

  if (decision === undefined || isBlank(decision.decidedAt) || isBlank(decision.reason)) return 'no-decision'
  if (authority === 'unregistered') return 'signer-unregistered'
  if (decision.actor !== 'human' || isBlank(decision.signer)) return 'not-human'
  if (authority === 'revoked') return 'authority-revoked'
  if (authority !== 'active') return 'authority-unknown'
  if (decision.verdict === 'request-changes') return 'changes-requested'
  if (decision.verdict !== 'approve-once') return 'rejected'

  for (const [part, reason] of SCOPE_REFUSALS) {
    if (scope[part] !== request.scope[part] || scope[part] !== decision.scope[part]) return reason
  }

  const checks = Object.values(current.requiredChecks)
  if (checks.includes('failed')) return 'check-failed'
  if (checks.includes('pending')) return 'check-pending'
  if (checks.length === 0 || checks.some((status) => status !== 'passed')) return 'check-missing'

  if (consumption === 'completed') return 'already-consumed'
  return consumption === 'unused' ? undefined : 'outcome-uncertain'
}

const isBlank = (value: string | number): boolean => String(value).trim() === ''
