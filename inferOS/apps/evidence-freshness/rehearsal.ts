import { assess, plans, review, type Candidate, type Finding, type Run } from './freshness.ts'

const at = (time: string) => new Date(`2026-12-02T${time}:00Z`)
const first = { revision: 'fixture-A', artifact: 'build-A', mergedAt: at('00:00') }
const fixed = { revision: 'fixture-B', artifact: 'build-B', mergedAt: at('07:20') }

export const finding: Finding = {
  id: 'example-1', suite: 'FAC-556', scope: 'offline-helper/v1/repository', owner: 'supply chain',
  remediationTarget: fixed.revision,
  decisions: [{
    id: 'example-review', scope: 'offline-helper/v1/repository', approver: 'fixture-reviewer',
    rationale: 'Inherited fixture awaiting removal from the next build',
    decidedAt: new Date('2026-12-01T08:00:00Z'), reviewAt: at('07:15'), expiresAt: at('07:18'),
  }],
}

function run(candidate: Candidate, plan: (typeof plans)[number], trigger: Run['trigger'], startedAt: Date): Run {
  const { revision, artifact } = candidate
  return {
    suite: plan.suite, revision, artifact, trigger, owner: plan.owner, startedAt, elapsedMs: 60_000,
    disposition: 'passed', reportedAt: new Date(startedAt.getTime() + 60_000),
    evidence: `fixture://${revision}/${plan.suite}/${trigger}/${startedAt.toISOString()}`,
  }
}

const endurance = plans[1]
const merged = plans.map((plan) => run(first, plan, 'merge', first.mergedAt))
const daily = plans.map((plan) => run(first, plan, 'daily', at(`0${plan.hour}:00`)))
const failed: Run = { ...run(first, endurance, 'daily', at('07:11')), disposition: 'failed' }
const repeated: Run = {
  ...run(first, endurance, 'daily', at('07:13')), disposition: 'failed', owner: 'reliability lead',
}
const regression: Run = {
  ...repeated, disposition: 'regression', reportedAt: at('07:18'), evidence: repeated.evidence + '/confirmed',
}
const history = [
  ...merged, ...daily.filter((record) => record.suite !== endurance.suite),
  run(first, endurance, 'manual', at('07:02')), failed, repeated, regression,
  { ...run(first, endurance, 'daily', at('07:15')), owner: 'reliability lead' },
  ...plans.map((plan) => {
    const result = run(fixed, plan, 'merge', fixed.mergedAt)
    if (plan.suite === endurance.suite) result.resolves = regression.evidence
    if (plan.suite === finding.suite) result.remediates = { finding: finding.id, scope: finding.scope }
    return result
  }),
]

const times = {
  check: '07:10', inactive: '07:10', missed: '07:10', failed: '07:12', handoff: '07:14',
  retry: '07:16', late: '07:18', corrected: '07:22',
}
export type Scene = keyof typeof times

/** Each frame sees only results received by its simulated UTC clock. */
export function frame(scene: Scene) {
  const now = at(times[scene])
  const candidate = scene === 'corrected' ? fixed : first
  const records = scene === 'check' || scene === 'inactive' ? [...merged, ...daily] : history
  const rows = plans.map((plan) => {
    const active = scene !== 'inactive' || plan.suite !== 'FAC-554'
    return assess(plan, candidate, active ? records : [], now, active)
  })
  const exception = review(finding, now, rows.find((row) => row.suite === finding.suite))
  const decision = rows.some((row) => row.status === 'paused' || row.status === 'failed') ? 'paused'
    : rows.some((row) => row.status !== 'fresh') ? 'incomplete'
    : exception === 'closed' || exception === 'expiring' || exception === 'accepted' ? 'ready' : 'review'
  return { scene, now, candidate, rows, exception, decision }
}
