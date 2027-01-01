/** Proposed UTC times and ceilings for an in-memory rehearsal. No jobs are registered here. */
export const plans = [
  { suite: 'FAC-551', name: 'draft timings', owner: 'performance', hour: 1, minutes: 15, cores: 2, gib: 4 },
  { suite: 'FAC-552', name: 'load and nightly endurance', owner: 'reliability', hour: 2, minutes: 45, cores: 4, gib: 8 },
  { suite: 'FAC-553', name: 'browser budgets', owner: 'frontend', hour: 3, minutes: 20, cores: 4, gib: 8 },
  { suite: 'FAC-554', name: 'local model', owner: 'inference', hour: 4, minutes: 30, cores: 8, gib: 32 },
  { suite: 'FAC-555', name: 'static reports', owner: 'source review', hour: 5, minutes: 10, cores: 1, gib: 2 },
  { suite: 'FAC-556', name: 'dependencies', owner: 'supply chain', hour: 6, minutes: 15, cores: 2, gib: 4 },
  { suite: 'FAC-557', name: 'authorization', owner: 'access review', hour: 7, minutes: 10, cores: 2, gib: 4 },
] as const

type Plan = (typeof plans)[number]
export type Candidate = { revision: string; artifact: string; mergedAt: Date }
export type Run = {
  suite: Plan['suite']
  revision: string
  artifact: string
  owner: string
  trigger: 'merge' | 'daily' | 'manual'
  startedAt: Date
  elapsedMs: number
  reportedAt: Date
  disposition: 'passed' | 'failed' | 'regression' | 'cancelled' | 'incomplete'
  evidence: string
  resolves?: string
  remediates?: { finding: string; scope: string }
}

const minute = 60_000
const day = 1440 * minute
const completedAt = (run: Run) => run.startedAt.getTime() + run.elapsedMs

function valid(run: Run, plan: Plan) {
  return [run.evidence, run.owner, run.revision, run.artifact].every((value) => value.trim().length > 0) &&
    run.elapsedMs > 0 && run.elapsedMs <= plan.minutes * minute && completedAt(run) <= run.reportedAt.getTime()
}

/** Evaluate one merged candidate and the latest daily slot. Keep all attempts in receipt order. */
export function assess(plan: Plan, candidate: Candidate, history: Run[], now: Date, active: boolean) {
  const records = history.filter((run) => run.suite === plan.suite && run.reportedAt <= now)
    .toSorted((a, b) => a.reportedAt.getTime() - b.reportedAt.getTime())
  const observed = records.filter((run) => run.trigger !== 'manual')
  // Decide by completion, keeping a non-pass last on a tie. A late receipt cannot turn an older pass into a retry.
  const current = observed.filter((run) => run.revision === candidate.revision &&
    run.artifact === candidate.artifact && run.startedAt >= candidate.mergedAt)
    .toSorted((a, b) => completedAt(a) - completedAt(b) || Number(b.disposition === 'passed') - Number(a.disposition === 'passed'))
  const merge = current.findLast((run) => run.trigger === 'merge')
  const today = new Date(now).setUTCHours(plan.hour, 0, 0, 0)
  const slot = today > now.getTime() ? today - day : today
  const daily = merge?.disposition === 'passed' && valid(merge, plan) && slot > candidate.mergedAt.getTime()
  const dueAt = new Date((daily ? slot : candidate.mergedAt.getTime()) + plan.minutes * minute)
  const latest = daily ? current.findLast((run) => run.trigger === 'daily' && run.startedAt.getTime() >= slot) : merge
  const prior = latest ?? current.findLast((run) => run.disposition === 'passed' && valid(run, plan))
  const expiresAt = prior?.disposition === 'passed' && valid(prior, plan)
    ? new Date(completedAt(prior) + day) : null
  // A verified repair remains in history when an unrelated build arrives. A return to the regressed build still pauses.
  const fixes = observed.filter((fix) => fix.trigger === 'merge' && fix.disposition === 'passed' && valid(fix, plan) &&
    fix.resolves?.trim() && (current.includes(fix) || (fix.reportedAt <= candidate.mergedAt &&
      fix.revision !== candidate.revision && fix.artifact !== candidate.artifact)))
  const open = observed.filter((run) => run.disposition === 'regression' &&
    (run.revision === candidate.revision || run.artifact === candidate.artifact || !fixes.some((fix) =>
      fix.resolves === run.evidence && fix.revision !== run.revision && fix.artifact !== run.artifact && fix.startedAt >= run.reportedAt)))
  const owner = current.at(-1)?.owner.trim() || plan.owner
  function state() {
    if (open.length) return 'paused'
    if (!active) return 'inactive'
    if (!candidate.revision.trim() || !candidate.artifact.trim()) return 'incomplete'
    if (latest && !valid(latest, plan)) return 'incomplete'
    if (latest && latest.disposition !== 'passed') return latest.disposition
    if (expiresAt && now >= expiresAt) return 'stale'
    if (!latest) return now >= dueAt ? 'missed' : 'pending'
    return 'fresh'
  }
  const status = state()
  // A daily refresh renews this build's measurements. Keep its original remediation proof.
  const remediation = status === 'fresh' ? current.findLast((run) =>
    run.trigger === 'merge' && run.disposition === 'passed' && valid(run, plan) && run.remediates) : undefined
  const next = status === 'fresh' ? 'next UTC refresh' : status === 'pending' ? 'await deadline'
    : status === 'paused' || status === 'inactive' || status === 'failed' ? 'human review'
    : 'owner rerun'
  return {
    suite: plan.suite, owner, status, next, dueAt, expiresAt, trigger: daily ? 'daily' : 'merge',
    nextRefresh: new Date(slot + day), retryAt: next === 'owner rerun' ? new Date(now.getTime() + 5 * minute) : null,
    open: open.map((run) => run.evidence), verified: status === 'fresh' ? latest : undefined, remediation, records,
  }
}

export type Decision = {
  id: string
  scope: string
  rationale: string
  approver: 'fixture-reviewer'
  decidedAt: Date
  reviewAt: Date
  expiresAt: Date
}
export type Finding = {
  id: string
  suite: Plan['suite']
  owner: string
  scope: string
  remediationTarget: string
  decisions: Decision[]
}

/** Synthetic decisions track review only. They cannot change any suite verdict. */
export function review(finding: Finding, now: Date, row?: ReturnType<typeof assess>) {
  if (![finding.id, finding.owner, finding.scope, finding.remediationTarget].every((value) => value.trim())) return 'invalid'
  const proof = row?.remediation
  if (proof && proof.suite === finding.suite && proof.revision === finding.remediationTarget &&
    proof.remediates?.finding === finding.id && proof.remediates.scope === finding.scope &&
    proof.reportedAt <= now && row.expiresAt && row.expiresAt > now) return 'closed'
  const decisions = finding.decisions.filter((decision) => decision.decidedAt <= now)
  const last = decisions.at(-1)
  if (!last) return 'inherited'
  const seen = new Set<string>()
  for (const [index, decision] of decisions.entries()) {
    const previous = decisions[index - 1]
    if (!decision.id.trim() || seen.has(decision.id) || !decision.scope.trim() || !decision.rationale.trim() ||
      (previous && decision.decidedAt <= previous.decidedAt) ||
      !(decision.decidedAt < decision.reviewAt && decision.reviewAt <= decision.expiresAt) ||
      decision.expiresAt.getTime() - decision.decidedAt.getTime() > 7 * day) return 'invalid'
    seen.add(decision.id)
  }
  if (last.scope !== finding.scope) return 'scope changed'
  if (now >= last.expiresAt) return 'expired'
  if (now >= last.reviewAt) return 'review due'
  return last.expiresAt.getTime() - now.getTime() <= day ? 'expiring' : 'accepted'
}
