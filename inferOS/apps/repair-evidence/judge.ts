/** Pure rules over the receipts of one case: what may be added next, and what they prove so far. */
import { isDeepStrictEqual } from 'node:util'
import { DEFAULT_LIMITS, nextStep, spend, stableFailureText, type Attempt as Spent } from '../../domains/agent-budget/index.ts'
import type { BeforeTest, Fix, FixStart, Observation, PostMerge, Receipt, RepairCase, Status, Verification } from './records.ts'

const DAY = 86_400_000
const ms = (time: string) => Date.parse(time)
const lasted = (run: { startedAt: string; finishedAt: string }) => ms(run.finishedAt) - ms(run.startedAt)
/** Whole micro-dollars, so that adding cents does not miss a cap by a rounding error. */
const dollars = (value: number) => Math.round(value * 1e6) / 1e6

type Verdict = { result: 'passed' | 'failed' | 'unavailable'; reasons: string[] }
type Attempt = { start: FixStart; fix?: Fix; checks: Verification[]; merged: PostMerge[] }

export type View = {
  opened: RepairCase
  before: BeforeTest[]
  attempts: Attempt[]
}

export function view(records: readonly Receipt[]): View {
  const [opened, ...rest] = records
  if (opened?.kind !== 'case') throw new Error('the case was never opened')
  const result: View = { opened, before: [], attempts: [] }
  for (const record of rest) {
    const attempt = result.attempts.at(-1)
    if (record.kind === 'before-test') result.before.push(record)
    else if (record.kind === 'fix-start') result.attempts.push({ start: record, checks: [], merged: [] })
    else if (record.kind === 'case' || !attempt) throw new Error('the records of this case are damaged')
    else if (record.kind === 'fix') attempt.fix = record
    else if (record.kind === 'verification') attempt.checks.push(record)
    else attempt.merged.push(record)
  }
  return result
}

export const candidateOf = (attempt: Attempt | undefined) =>
  attempt?.fix?.outcome.status === 'candidate' ? attempt.fix.outcome : undefined

function differences(label: string, expected: Observation, observed: Observation): string[] {
  const { visible, ...store } = expected
  const { visible: seen, ...kept } = observed
  return [
    ...(visible === seen ? [] : [`${label}: visible result differs`]),
    ...(isDeepStrictEqual(store, kept) ? [] : [`${label}: stored value, revision or writes differ`]),
  ]
}

type Run = {
  clean: boolean
  neighbors: readonly { id: string; observed: Observation }[]
  checks: readonly { name: string; result: string }[]
}

/** `blocked` lists reasons why this run cannot say anything about the build, whatever else it saw. */
function compare(opened: RepairCase, label: string, replays: readonly Observation[], run: Run, blocked: string[]): Verdict {
  if (!run.clean) blocked.push('worktree was not clean')
  const failed = replays.flatMap((observed) => differences(label, opened.expected, observed))
  const missing: string[] = []
  for (const { id, expected } of opened.neighbors) {
    const rows = run.neighbors.filter((row) => row.id === id)
    if (rows.length === 0) missing.push(`neighbor ${id}: missing`)
    for (const { observed } of rows) failed.push(...differences(`neighbor ${id}`, expected, observed))
  }
  for (const name of opened.requiredChecks) {
    const results = run.checks.filter((check) => check.name === name).map((check) => check.result)
    if (results.includes('failed')) failed.push(`check ${name}: failed`)
    else if (results.length === 0 || results.includes('unavailable')) missing.push(`check ${name}: unavailable`)
  }
  if (blocked.length > 0) return { result: 'unavailable', reasons: blocked }
  if (failed.length > 0) return { result: 'failed', reasons: [...new Set(failed)] }
  return { result: missing.length > 0 ? 'unavailable' : 'passed', reasons: missing }
}

function judgeCheck(opened: RepairCase, attempt: Attempt, { outcome }: Verification): Verdict {
  if (outcome.status === 'unavailable') return { result: 'unavailable', reasons: [outcome.reason] }
  const blocked = [
    ...(isDeepStrictEqual(outcome.candidate, opened.observed) ? [] : ['faulty build: original failure not reproduced']),
    ...(isDeepStrictEqual(outcome.control, opened.expected) ? [] : ['healthy build: expected result not reproduced']),
    ...(outcome.boundary === 'unavailable' ? ['protected files check: unavailable'] : []),
    ...(isDeepStrictEqual(outcome.changedPaths.toSorted(), candidateOf(attempt)?.changedPaths.toSorted())
      ? [] : ['verifier read a different set of changed files']),
  ]
  return compare(opened, 'repair', outcome.repair, outcome, blocked)
}

function judgeMerged(opened: RepairCase, { outcome }: PostMerge): Verdict {
  if (outcome.status === 'unavailable') return { result: 'unavailable', reasons: [outcome.reason] }
  return compare(opened, 'merged build', outcome.merged, outcome, [])
}

/** Why a maintainer has to look at this repair before it can merge. */
function reviewReasons({ opened, before }: View, attempt: Attempt | undefined): string[] {
  const candidate = candidateOf(attempt)
  if (!attempt || !candidate) return []
  const inside = (path: string) => opened.scope.some((root) => path === root || path.startsWith(`${root}/`))
  const tests = before.flatMap((run) => run.testPaths)
  const reported = candidate.boundary === 'protected' ||
    attempt.checks.some(({ outcome }) => outcome.status === 'observed' && outcome.boundary === 'protected')
  return [
    ...(reported ? ['it changes a protected file'] : []),
    ...(candidate.changedPaths.every(inside) ? [] : ['it changes files outside the approved scope']),
    ...(candidate.changedPaths.some((path) => tests.includes(path)) ? ['it changes the failing regression'] : []),
  ]
}

/** The latest run of each kind decides. One failed merged run stays a recurrence. */
function verdicts({ opened }: View, attempt: Attempt | undefined) {
  const check = attempt?.checks.at(-1)
  const merged = (attempt?.merged ?? []).map((run) => ({ run, verdict: judgeMerged(opened, run) }))
  return {
    check,
    checked: attempt && check ? judgeCheck(opened, attempt, check) : undefined,
    recurrences: merged.filter(({ verdict }) => verdict.result === 'failed'),
    merged: merged.find(({ verdict }) => verdict.result === 'failed') ??
      merged.findLast(({ verdict }) => verdict.result === 'passed') ?? merged.at(-1),
  }
}

/** Names the failure that an attempt left, for the rule that stops on a repeated one. */
function failureOf(state: View, attempt: Attempt): string | undefined {
  if (attempt.fix?.outcome.status === 'failed') return stableFailureText(attempt.fix.outcome.failure)
  const { check, checked, recurrences: [recurrence] } = verdicts(state, attempt)
  const seen = recurrence?.run.outcome.status === 'observed' ? recurrence.run.outcome.merged
    : check?.outcome.status === 'observed' ? check.outcome.repair : []
  const verdict = recurrence?.verdict ?? checked
  return verdict?.result === 'failed' ? stableFailureText(JSON.stringify([verdict.reasons, seen])) : undefined
}

/** Repairs, their checks and the before-test share one budget. Merged runs are not repair work. */
function budget(state: View, now: number) {
  const { opened: { limits }, before, attempts } = state
  const around = [...before, ...attempts.flatMap(({ checks }) => checks)]
  const activeMs = [...around, ...attempts.map(({ start, fix }) =>
    fix ?? { startedAt: start.startedAt, finishedAt: new Date(Math.max(now, ms(start.startedAt))).toISOString() })]
    .reduce((total, run) => total + lasted(run), 0)
  const usage = (run: { costUsd: number | null } | undefined) => ({ usage: { costUsd: run?.costUsd ?? undefined } })
  const repairs: Spent[] = attempts.map((attempt) => ({ failure: failureOf(state, attempt), ...usage(attempt.fix) }))
  const other = spend(around.map(usage), 'costUsd')
  const own = spend(repairs, 'costUsd')
  const costUsd = dollars(other.known + own.known)
  const cap = limits.costUsd
  const step = nextStep({
    activeMs, attempts: repairs, cancelled: false, extendedAfter: 0,
    limits: {
      attempts: limits.attempts, activeMs: limits.activeMs, sameFailure: DEFAULT_LIMITS.sameFailure,
      // Only repairs are attempts, so what the other runs cost comes off the cap.
      costUsd: cap === null ? undefined : dollars(cap - other.known),
    },
  })
  return {
    activeMs, costUsd, unknownCosts: other.unknownAttempts + own.unknownAttempts, attempts: attempts.length,
    overtime: activeMs >= limits.activeMs, overspent: cap !== null && costUsd >= cap,
    repairStop: step.attempt ? null : step.reason,
  }
}

/** Two cases about the same issue, thread or failing build share one budget, whatever they are called. */
export const isSameCase = (a: RepairCase, b: RepairCase) =>
  a.caseId === b.caseId || a.linearId === b.linearId || a.rootReference === b.rootReference ||
  (a.candidateCommit === b.candidateCommit && a.testFingerprint === b.testFingerprint)

const PINNED = ['jobId', 'baseCommit', 'candidateCommit', 'testFingerprint', 'fixtureFingerprint'] as const

const endOf = (record: Receipt) =>
  record.kind === 'case' ? record.confirmedAt : record.kind === 'fix-start' ? record.startedAt : record.finishedAt

/** Why `record` cannot follow `records`, or undefined if it can. */
export function refuse(records: readonly Receipt[], record: Exclude<Receipt, RepairCase>, now: Date): string | undefined {
  const state = view(records)
  const { opened, before, attempts } = state
  const attempt = attempts.at(-1)

  for (const key of PINNED) if (record[key] !== opened[key]) return `different-${key}`
  if (ms(endOf(record)) > now.getTime()) return 'future-time'
  const previous = records.at(-1)
  if (ms(endOf(record)) < ms(record.startedAt) || (previous && ms(record.startedAt) < ms(endOf(previous)))) return 'out-of-order'
  const finishes = record.kind === 'fix' && attempt?.start.runId === record.runId && !attempt.fix
  if (!finishes && records.some((known) => known.runId === record.runId)) return 'reused-run'

  const repairs = record.kind === 'before-test' || record.kind === 'fix-start' || record.kind === 'fix'
  const { actor } = record
  if (repairs ? actor.role !== 'repairer' || actor.access !== 'edit' : actor.role !== 'verifier' || actor.access !== 'read-only') return 'wrong-role'
  const others = records.flatMap((known) => known.kind !== 'case' && known.actor.role !== actor.role ? [known.actor] : [])
  if (others.some((other) => other.id === actor.id || other.session === actor.session || other.worktree === actor.worktree)) return 'not-independent'

  const reproduced = before.at(-1)
  const known = [opened.baseCommit, opened.candidateCommit, ...before.map((run) => run.regressionCommit)]
  const { check, checked, recurrences } = verdicts(state, attempt)
  const spent = budget(state, ms(record.startedAt))
  const candidate = candidateOf(attempt)

  switch (record.kind) {
    case 'before-test':
      if (isReproduced(opened, reproduced)) return 'already-reproduced'
      if (record.parentCommit !== opened.candidateCommit) return 'wrong-parent'
      if (known.slice(0, 2).includes(record.regressionCommit)) return 'not-a-checkpoint'
      return spent.overtime ? 'budget-time' : spent.overspent ? 'budget-cost' : undefined
    case 'fix-start':
      if (!isReproduced(opened, reproduced)) return 'not-reproduced'
      if (attempt && !attempt.fix) return 'attempt-open'
      if (attempt && attempt.merged.length > 0 && recurrences.length === 0) return 'already-merged'
      if (candidate && (checked === undefined || checked.result === 'unavailable')) return 'verification-pending'
      return spent.repairStop === null ? undefined : `budget-${spent.repairStop}`
    case 'fix': {
      if (!attempt || !finishes) return 'no-open-attempt'
      if (record.startedAt !== attempt.start.startedAt || !isDeepStrictEqual(actor, attempt.start.actor)) return 'different-attempt'
      if (record.outcome.status !== 'candidate') return undefined
      const earlier = attempts.flatMap((item) =>
        [candidateOf(item)?.repairCommit, ...item.merged.map((run) => run.mergedCommit)].filter((commit) => commit !== undefined))
      const { repairCommit, repairTree, parentCommit } = record.outcome
      if ([...known, ...earlier].includes(repairCommit) || repairTree === opened.baseTree) return 'not-a-new-repair'
      return [reproduced?.regressionCommit, ...earlier].includes(parentCommit) ? undefined : 'wrong-parent'
    }
    case 'verification':
      if (!attempt || !candidate) return 'no-repair'
      if (record.repairCommit !== candidate.repairCommit) return 'stale-revision'
      if (attempt.merged.length > 0) return 'already-merged'
      if (checked?.result === 'failed') return 'repair-already-failed'
      if (spent.overtime) return 'budget-time'
      // The first check belongs to its repair, as it does in tooling/agent-task. Another one needs money left.
      return check && spent.overspent ? 'budget-cost' : undefined
    case 'post-merge':
      if (!candidate || !check || checked?.result !== 'passed' || spent.overtime) return 'not-verified'
      if (recurrences.length > 0) return 'repair-already-failed'
      if (record.repairCommit !== candidate.repairCommit) return 'stale-revision'
      if ([...known, ...attempts.slice(0, -1).map((item) => candidateOf(item)?.repairCommit)].includes(record.mergedCommit)) return 'not-the-merged-build'
      if (ms(record.mergedAt) < ms(check.finishedAt)) return 'merged-before-proof'
      return ms(record.mergedAt) > ms(record.startedAt) ? 'out-of-order' : undefined
  }
}

const isReproduced = (opened: RepairCase, before: BeforeTest | undefined) =>
  before?.outcome.status === 'observed' && isDeepStrictEqual(before.outcome.observed, opened.observed)

const NEXT: Record<Status, string> = {
  'awaiting-before-test': 'Run the frozen test on the faulty build and record it failing.',
  triage: 'The failure did not match the confirmed symptom. Return the case to triage.',
  'awaiting-fix': 'Repair the cause within the budget that is left.',
  repairing: 'Record how the open attempt ended, also if it was interrupted.',
  'awaiting-verification': 'Run a fresh read-only verification of the exact current revision.',
  'needs-review': 'A maintainer reviews the boundary and decides. This ledger cannot record an approval.',
  verified: 'A maintainer reviews the candidate. Nothing merges by itself.',
  'merged-unproven': 'Run the regression on the merged revision in a clean worktree.',
  closed: 'Keep the regression and watch for a recurrence.',
  reopened: 'The owner inspects the recurrence and repairs it within the budget that is left.',
  paused: 'Stop. Keep the worktree, diff and last errors. A maintainer decides whether to go on.',
}

/** What the receipts show at `now`. `head` is the current pull request commit, if the caller knows it. */
export function assess(records: readonly Receipt[], { now, head }: { now: Date; head?: string | undefined }) {
  const state = view(records)
  const { opened, before } = state
  const attempt = state.attempts.at(-1)
  const candidate = candidateOf(attempt)
  const { check, checked, recurrences, merged } = verdicts(state, attempt)
  const spent = budget(state, now.getTime())
  const review = reviewReasons(state, attempt)

  const moved = head !== undefined && head !== candidate?.repairCommit
  const expired = check !== undefined && now.getTime() - ms(check.finishedAt) >= DAY
  const stale = checked?.result === 'passed' && !merged && (moved || expired)
  const verification = stale ? 'stale' : checked?.result ?? 'none'

  function phase(): Status {
    const run = before.at(-1)
    if (!run || run.outcome.status === 'unavailable') return 'awaiting-before-test'
    if (!isReproduced(opened, run)) return 'triage'
    if (recurrences.length > 0) return 'reopened'
    if (attempt && !attempt.fix) return 'repairing'
    if (!candidate || verification === 'failed') return 'awaiting-fix'
    if (review.length > 0) return 'needs-review'
    if (merged) return merged.verdict.result === 'passed' ? 'closed' : 'merged-unproven'
    return verification === 'passed' ? 'verified' : 'awaiting-verification'
  }
  function stopFor(current: Status) {
    if (current === 'closed' || current === 'merged-unproven' || current === 'triage') return null
    if (current === 'awaiting-fix' || current === 'reopened') return spent.repairStop
    if (spent.overtime) return 'time'
    const rerun = current === 'awaiting-before-test' ? before.length > 0 : verification === 'unavailable' || verification === 'stale'
    return rerun && spent.overspent ? 'cost' : null
  }
  const current = phase()
  const stop = stopFor(current)
  // A recurrence stays visible as one, even when no budget is left to repair it.
  const status: Status = stop === null || current === 'reopened' ? current : 'paused'
  return {
    caseId: opened.caseId, linearId: opened.linearId, owner: opened.owner, source: opened.source,
    status, next: stop !== null && current === 'reopened' ? NEXT.paused : NEXT[status],
    verification, postMerge: merged?.verdict.result ?? 'none',
    reasons: [
      ...(recurrences[0]?.verdict.reasons ?? (merged && merged.verdict.result !== 'passed' ? merged.verdict.reasons : checked?.reasons) ?? []),
      ...(stale ? [moved ? 'the pull request has another commit' : 'the verification is older than 24 hours'] : []),
      ...review,
    ],
    candidateCommit: opened.candidateCommit, repairCommit: candidate?.repairCommit ?? null,
    mergedCommit: merged?.run.mergedCommit ?? null, headChecked: head !== undefined,
    recurrence: recurrences.flatMap(({ run }) => run.evidence),
    budget: {
      attempts: spent.attempts, maxAttempts: opened.limits.attempts,
      activeMs: spent.activeMs, maxActiveMs: opened.limits.activeMs,
      costUsd: spent.costUsd, maxCostUsd: opened.limits.costUsd, unknownCosts: spent.unknownCosts, stop,
    },
  }
}
export type Assessment = ReturnType<typeof assess>
