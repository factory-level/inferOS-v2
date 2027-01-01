/** Two made-up demonstrations: how a static analysis report is judged, and how evidence ages and is repaired. */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { toEvidence } from '../../infra/dependency-evidence/evidence.ts'
import { createCatalogRepository, createScenario, entryFor, GEO_USE } from '../../infra/dependency-evidence/fixtures.ts'
import { checkCandidate, sha256 } from '../../infra/dependency-evidence/gate.ts'
import { judge, writeScan, type ScanOptions } from '../../infra/static-analysis/fixtures.ts'
import { AFTER, BEFORE } from '../../libs/dependency-evidence/fixtures.ts'
import type { StaticAnalysisRecord, Trigger } from '../../libs/static-analysis/report.ts'
import type { Candidate, Finding } from '../evidence-freshness/freshness.ts'
import { exceptionScope, sealDependencies, sealStaticAnalysis, trace, type Sealed } from './receipts.ts'

interface Step { step: string; expected: string; observed: string }

/** 0 when every step went as expected, 1 when one did not and 2 when nothing ran. */
export function statusOf(rows: readonly Step[]): 0 | 1 | 2 {
  if (rows.length === 0) return 2
  return rows.every(({ expected, observed }) => expected === observed) ? 0 : 1
}

function scanned(options: ScanOptions, about: Parameters<typeof judge>[1], withoutReport = false): StaticAnalysisRecord {
  const scan = writeScan(options)
  try {
    if (withoutReport) rmSync(join(scan.root, 'scan/candidate/actions.sarif'))
    return judge(scan, about)
  } finally {
    scan.remove()
  }
}

export function runReports() {
  const row = (step: string, expected: StaticAnalysisRecord['status'], record: StaticAnalysisRecord) => {
    const { status, exitCode, reasons, counts, coverage, revision, provider, policyVersion, owner, expiresAt, decisions } = record
    return { step, expected, observed: status, exitCode, reasons, counts, coverage, revision, provider, policyVersion, owner, expiresAt, decisions }
  }
  const exceptionEnds = '2026-12-31T00:00:00Z'
  return [
    row('clean report', 'passed', scanned({}, {})),
    row('new blocking finding', 'failed', scanned({ findings: 1 }, {})),
    row('new advisory finding', 'passed', scanned({ findings: 1, severity: 5 }, {})),
    row('finding under a reviewed exception', 'passed', scanned({ findings: 1, exceptionEnds }, {})),
    row('the same finding after the exception ends', 'failed', scanned({ findings: 1, exceptionEnds }, { now: exceptionEnds })),
    row('report past its age limit', 'incomplete', scanned({}, { now: '2027-01-07T10:00:00Z' })),
    row('a file was not analysed', 'incomplete', scanned({ analysedFiles: 1 }, {})),
    row('report for another revision', 'incomplete', scanned({}, { revision: '2'.repeat(40) })),
    row('report never arrived', 'incomplete', scanned({}, {}, true)),
    row('fixed and scanned again', 'passed', scanned({}, {})),
  ]
}

/** Rewrites a failed receipt as a pass that agrees with itself. Only its ID still belongs to the failure. */
export const claimPass = (text: string): string => text
  .replace('"status":"failed","exitCode":1', '"status":"passed","exitCode":0').replace('"newBlocking":1', '"newBlocking":0')

const day = (number: 2 | 3, clock: string) => new Date(`2030-01-0${number}T${clock}:00Z`)
const ENDS = day(3, '06:00')
const APPROVED = new Date('2030-01-01T00:00:00Z')

export function runTimeline() {
  const repository = createCatalogRepository()
  try {
    const repair = { lockfile: BEFORE, content: 'draft D-17, own formula\n' }
    const base = repository.mergeWithInventory(AFTER, entryFor(GEO_USE))
    const first = createScenario(repository, base)
    type Scenario = typeof first

    const ledger: Sealed[] = []
    /** A run takes one minute and reports a minute later. */
    const reported = (at: Date) => new Date(at.getTime() + 120_000)
    const scan = ({ candidate }: Scenario, at: Date, trigger: Trigger, findings: number, withoutReport = false) => {
      const { revision, artifact } = candidate
      const record = scanned({
        revision, findings, scannedAt: at.toISOString(), exceptionEnds: ENDS.toISOString(), exceptionApproved: APPROVED.toISOString(),
      }, { revision, trigger, now: reported(at).toISOString() }, withoutReport)
      ledger.push(sealStaticAnalysis(record, sha256(artifact), reported(at)))
      return record
    }
    const checkDependencies = ({ candidate, trusted }: Scenario, at: Date, trigger: Trigger) => {
      const run = { owner: 'supply chain', trigger, command: 'node inferOS/apps/security-evidence/cli.ts timeline', elapsedMs: 60_000 }
      // The first build already contained the library, so its dependencies need no decision.
      const check = checkCandidate(candidate, { ...trusted, now: at })
      ledger.push(sealDependencies(toEvidence(candidate, check, run), at, reported(at)))
    }

    const buildOf = ({ candidate }: Scenario, mergedAt: Date): Candidate =>
      ({ revision: candidate.revision, artifact: sha256(candidate.artifact), mergedAt })
    const before = buildOf(first, day(2, '00:00'))
    // The same source and bytes as the repair below. Only its reviewed base is still to come.
    const after = buildOf(createScenario(repository, base, repair), day(3, '08:00'))

    const { policyVersion } = scan(first, before.mergedAt, 'push', 1)
    checkDependencies(first, before.mergedAt, 'push')
    const scope = exceptionScope(policyVersion)
    const finding: Finding = {
      id: 'SA-1', suite: 'FAC-555', owner: 'source review', scope, remediationTarget: after.revision,
      decisions: [{
        id: 'example-review', scope, rationale: 'Made-up finding until the next build', approver: 'fixture-reviewer',
        decidedAt: APPROVED, reviewAt: ENDS, expiresAt: ENDS,
      }],
    }
    const look = (step: string, expected: string, candidate: Candidate, now: Date, receipts: readonly Sealed[] = ledger) => {
      const { decision, ...rest } = trace(candidate, receipts, finding, now)
      return { step, expected, observed: decision, now, revision: candidate.revision, artifact: candidate.artifact, ...rest }
    }

    const rows = [look('merged', 'ready', before, day(2, '00:10'))]
    scan(first, day(2, '05:00'), 'schedule', 1, true)
    checkDependencies(first, day(2, '06:00'), 'schedule')
    rows.push(look('static report missing', 'incomplete', before, day(2, '06:20')))
    scan(first, day(2, '06:25'), 'workflow_dispatch', 1)
    rows.push(look('rerun by hand', 'incomplete', before, day(2, '06:30')))
    scan(first, day(2, '06:35'), 'schedule', 1)
    rows.push(look('scheduled rerun', 'ready', before, day(2, '06:40')))
    rows.push(look('overnight runs missed', 'incomplete', before, day(3, '06:16')))
    scan(first, day(3, '06:20'), 'schedule', 1)
    const failedScan = ledger.length - 1
    // The catalog command always reads the current reviewed base, so the library is revoked only now.
    const repaired = createScenario(repository, repository.merge(entryFor(GEO_USE, { status: 'revoked' })), repair)
    checkDependencies({ ...first, trusted: { ...first.trusted, baseline: repaired.trusted.baseline } }, day(3, '06:22'), 'schedule')
    rows.push(look('exception ended, library revoked', 'paused', before, day(3, '06:30')))
    scan(repaired, after.mergedAt, 'push', 0)
    checkDependencies(repaired, after.mergedAt, 'push')
    rows.push(look('corrected revision', 'ready', after, day(3, '08:10')))
    const edited = ledger.map((sealed, index) =>
      index === failedScan ? { ...sealed, text: claimPass(sealed.text) } : sealed)
    rows.push(look('receipt edited afterwards', 'incomplete', after, day(3, '08:10'), edited))
    return rows
  } finally {
    repository.remove()
  }
}
