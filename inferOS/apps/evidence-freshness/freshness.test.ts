import { expect, it } from 'vitest'
import { assess, plans, review, type Run } from './freshness.ts'
import { finding, frame, type Scene } from './rehearsal.ts'

const fixture = { revision: 'example', artifact: 'sample', mergedAt: new Date('2026-12-01T23:00Z') }
const proof: Run = {
  ...fixture, suite: 'FAC-551', owner: 'performance', trigger: 'merge', disposition: 'passed',
  startedAt: fixture.mergedAt, elapsedMs: 60_000, reportedAt: new Date('2026-12-01T23:01Z'), evidence: 'fixture://1',
}
function result(time: string, records: Run[]) {
  return assess(plans[0], fixture, records, new Date(time), true)
}
function load(scene: Scene) {
  const row = frame(scene).rows.find((item) => item.suite === 'FAC-552')
  if (!row) throw new Error('missing endurance suite')
  return row
}

it('requires a matching merge and daily run for all seven suites under the proposed ceilings', () => {
  const check = frame('check')
  expect(check.decision).toBe('ready')
  expect(check.rows.map((row) => row.suite)).toEqual([
    'FAC-551', 'FAC-552', 'FAC-553', 'FAC-554', 'FAC-555', 'FAC-556', 'FAC-557',
  ])
  for (const row of check.rows) {
    expect(row.status).toBe('fresh')
    expect(row.records.map((run) => run.trigger)).toEqual(['merge', 'daily'])
  }
  expect(frame('inactive')).toMatchObject({ decision: 'incomplete' })
  expect(frame('inactive').rows.find((row) => row.suite === 'FAC-554')?.status).toBe('inactive')
})

it('distinguishes a pending run from a miss at the deadline and never substitutes a manual rehearsal', () => {
  expect(result('2026-12-01T23:14Z', []).status).toBe('pending')
  const late = '2026-12-01T23:15Z'
  for (const rows of [
    [], [{ ...proof, trigger: 'manual' }], [{ ...proof, trigger: 'daily' }],
    [{ ...proof, revision: 'different' }], [{ ...proof, artifact: 'different' }],
  ] satisfies Run[][]) {
    expect(result(late, rows).status).toBe('missed')
  }
  expect(load('missed')).toMatchObject({
    status: 'missed', trigger: 'daily', dueAt: new Date('2026-12-02T02:45Z'),
    retryAt: new Date('2026-12-02T07:15Z'),
  })
})

it('keeps cancelled, incomplete, missing, overrun and stale evidence distinct', () => {
  const now = '2026-12-01T23:30Z'
  expect(result(now, [{ ...proof, disposition: 'cancelled' }]).status).toBe('cancelled')
  expect(result(now, [{ ...proof, disposition: 'incomplete' }]).status).toBe('incomplete')
  expect(result(now, [{ ...proof, evidence: '' }]).status).toBe('incomplete')
  expect(result(now, [{ ...proof, elapsedMs: 960_000, reportedAt: new Date(now) }]).status).toBe('incomplete')
  expect(result(now, [proof]).status).toBe('fresh')
  expect(result('2026-12-02T23:01Z', [proof]).status).toBe('stale')
})

it.each(['merge', 'daily'] as const)('preserves a newer %s failure when an older pass arrives late', (trigger) => {
  const day = trigger === 'merge' ? '2026-12-01T23:' : '2026-12-02T01:'
  const at = (minutes: string) => new Date(`${day}${minutes}Z`)
  const earlier = { ...proof, trigger, startedAt: at('00'), reportedAt: at('10'), evidence: 'fixture://earlier' }
  const failed: Run = {
    ...proof, trigger, startedAt: at('03'), reportedAt: at('04'), evidence: 'fixture://error',
    owner: 'new owner', disposition: 'failed',
  }
  const attempts = [earlier, failed, ...(trigger === 'daily' ? [proof] : [])]
  const latest = result(`${day}11Z`, attempts)
  expect(latest).toMatchObject({ status: 'failed', owner: 'new owner', next: 'human review' })
  expect(latest.records.at(-1)).toBe(earlier)
  const tied = { ...earlier, startedAt: failed.startedAt }
  expect(result(`${day}11Z`, [...attempts, tied]).status).toBe('failed')
  const retry = { ...earlier, startedAt: at('12'), reportedAt: at('13'), evidence: 'fixture://retry' }
  expect(result(`${day}13Z`, [...attempts, retry]).verified).toBe(retry)
})

it('refuses blank evidence, identity or ownership even when compared with the same blank value', () => {
  const now = new Date('2026-12-01T23:05Z')
  for (const key of ['revision', 'artifact', 'owner', 'evidence'] as const) {
    const candidate = { ...fixture, [key]: '  ' }
    const row = assess(plans[0], candidate, [{ ...proof, [key]: '  ' }], now, true)
    expect(row.status).toBe('incomplete')
    expect(row.verified).toBeUndefined()
    expect(row.owner).toBe('performance')
  }
  for (const key of ['id', 'owner', 'scope', 'remediationTarget'] as const) {
    expect(review({ ...finding, [key]: '  ' }, now)).toBe('invalid')
  }
  for (const key of ['id', 'scope', 'rationale'] as const) {
    expect(review({ ...finding, decisions: finding.decisions.map((item) => ({ ...item, [key]: '  ' })) }, now)).toBe('invalid')
  }
})

it('groups repeat failures under one owner and holds a late regression until the verified replacement', () => {
  expect(load('failed')).toMatchObject({ status: 'failed', owner: 'reliability' })
  const handoff = load('handoff')
  expect(handoff.owner).toBe('reliability lead')
  expect(handoff.records.filter((row) => row.disposition === 'failed')).toHaveLength(2)
  expect(frame('retry')).toMatchObject({ exception: 'review due', decision: 'review' })
  expect(frame('late')).toMatchObject({ decision: 'paused', exception: 'expired' })
  const late = load('late')
  expect(late.open).toHaveLength(1)
  const corrected = frame('corrected')
  const repaired = load('corrected')
  expect(corrected).toMatchObject({ decision: 'ready', exception: 'closed' })
  expect(repaired.records.slice(0, -1)).toEqual(late.records)
  expect(repaired.verified?.resolves).toBe(late.open[0])
  const fix = repaired.verified
  if (!fix) throw new Error('missing verified fix')
  for (const attempt of [
    { ...fix, resolves: 'other' }, { ...fix, trigger: 'manual' }, { ...fix, artifact: 'build-A' },
    { ...fix, disposition: 'incomplete' },
  ] satisfies Run[]) {
    expect(assess(plans[1], corrected.candidate, [...late.records, attempt], corrected.now, true).status).toBe('paused')
  }
})

it('reopens changed scope and expired decisions, and requires a separate bounded extension', () => {
  const [first] = finding.decisions
  if (!first) throw new Error('missing example review')
  expect(review(finding, new Date('2026-12-01T07:00Z'))).toBe('inherited')
  expect(review(finding, first.decidedAt)).toBe('expiring')
  expect(review({ ...finding, scope: 'different' }, first.decidedAt)).toBe('scope changed')
  expect(review(finding, first.expiresAt)).toBe('expired')
  const fresh = {
    ...first, id: 'next-review', decidedAt: first.expiresAt, reviewAt: new Date('2026-12-03T12:00Z'),
    expiresAt: new Date('2026-12-04T12:00Z'),
  }
  for (const invalid of [first, { ...fresh, rationale: '' }, { ...fresh, expiresAt: new Date('2027-01-01T12:00Z') }]) {
    expect(review({ ...finding, decisions: [first, invalid] }, fresh.decidedAt)).toBe('invalid')
  }
  expect(review({ ...finding, decisions: [first, fresh] }, fresh.decidedAt)).toBe('accepted')
  const corrected = frame('corrected')
  expect(review(finding, corrected.now, load('corrected'))).toBe('expired')
  expect(review({ ...finding, scope: 'different' }, corrected.now, corrected.rows[5])).toBe('scope changed')
})

it('retains a verified historical fix without letting a later pass certify the original artifact', () => {
  const repaired = load('corrected')
  const fix = repaired.verified
  if (!fix) throw new Error('missing verified correction')
  const next = { revision: 'fixture-C', artifact: 'build-C', mergedAt: new Date('2026-12-02T08:00Z') }
  const now = new Date('2026-12-02T08:01Z')
  const clean: Run = {
    ...proof, ...next, suite: 'FAC-552', startedAt: next.mergedAt, reportedAt: now, evidence: 'fixture://C',
  }
  const pending = load('late').records
  const check = (attempt: Run) => assess(plans[1], next, [...pending, attempt, clean], now, true)
  expect(check(fix)).toMatchObject({ status: 'fresh', open: [], verified: clean })
  for (const wrong of [
    { ...fix, trigger: 'manual' }, { ...fix, resolves: 'other' }, { ...fix, owner: ' ' },
    { ...fix, evidence: '' }, { ...fix, disposition: 'incomplete' }, { ...fix, artifact: 'build-A' },
  ] satisfies Run[]) {
    expect(check(wrong).status).toBe('paused')
  }
  const oldArtifact = { ...next, artifact: 'build-A' }
  const reverted = { ...clean, artifact: 'build-A' }
  expect(assess(plans[1], oldArtifact, [...repaired.records, reverted], now, true).status).toBe('paused')
})

it('retains the scoped closure when the same artifact receives a fresh daily report', () => {
  const { rows, candidate } = frame('corrected')
  const fixed = rows.find((row) => row.suite === 'FAC-556')
  if (!fixed?.remediation) throw new Error('missing remediation record')
  const tomorrow = new Date('2026-12-03T06:01Z')
  const daily: Run = {
    ...proof, suite: 'FAC-556', trigger: 'daily', revision: candidate.revision, artifact: candidate.artifact,
    startedAt: new Date('2026-12-03T06:00Z'), reportedAt: tomorrow, evidence: 'fixture://daily-refresh',
  }
  const refreshed = assess(plans[5], candidate, [...fixed.records, daily], tomorrow, true)
  expect(refreshed.verified?.evidence).toBe('fixture://daily-refresh')
  expect(refreshed.remediation?.evidence).toBe(fixed.remediation.evidence)
  expect(review(finding, tomorrow, refreshed)).toBe('closed')
})
