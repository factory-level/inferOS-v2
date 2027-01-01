// A made-up scan on disk, for the tests and the demo. No scanner wrote it, and it describes no real code.
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { evaluate, type StaticAnalysisRecord, type Trigger } from '../../libs/static-analysis/report.ts'
import { readReports } from './reports.ts'

/** Stands in every finding, and must appear in nothing we publish. */
export const DETAIL = 'planted-detail'
export const REVISION = '1'.repeat(40)
const BASELINE = '3'.repeat(40)
const SCANNED = '2026-12-30T10:00:00Z'

export interface ScanOptions {
  revision?: string
  baseline?: string
  scannedAt?: string
  /** New findings, and how severe they are. */
  findings?: number
  severity?: number
  /** Of two files. */
  analysedFiles?: number
  blockingSeverity?: number
  /** When a reviewed exception for the first finding ends. */
  exceptionEnds?: string
  exceptionApproved?: string
}

export interface Scan { root: string; remove(): void }

const place = (index: number) => ({ uri: `packages/${DETAIL}.ts`, hash: `${DETAIL}:${index + 1}` })

function sarif(findings: number, severity: number) {
  return {
    version: '2.1.0',
    runs: [{
      tool: { driver: { name: 'CodeQL', semanticVersion: '2.27.7', rules: [{ id: DETAIL, properties: { 'security-severity': String(severity) } }] } },
      results: Array.from({ length: findings }, (_, index) => ({
        ruleId: DETAIL,
        message: { text: DETAIL },
        locations: [{ physicalLocation: { artifactLocation: { uri: place(index).uri } } }],
        partialFingerprints: { primaryLocationLineHash: place(index).hash },
      })),
    }],
  }
}

/** Writes a scan in which every part agrees, and the policy that applies to it. */
export function writeScan({
  revision = REVISION, baseline = BASELINE, scannedAt = SCANNED, findings = 0, severity = 8.8, analysedFiles = 2, blockingSeverity = 7,
  exceptionEnds, exceptionApproved = '2026-12-01T00:00:00Z',
}: ScanOptions = {}): Scan {
  const root = mkdtempSync(join(tmpdir(), 'static-analysis-'))
  const put = (file: string, value: unknown) => {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), JSON.stringify(value))
  }
  const first = place(0)
  put('policy/policy.json', { owner: 'source review', blockingSeverity, maxAgeHours: 192, languages: ['actions'] })
  put('policy/exceptions.json', exceptionEnds === undefined ? [] : [{
    id: 'SA-1', key: createHash('sha256').update(JSON.stringify([DETAIL, first.uri, first.hash])).digest('hex'), alert: 12,
    reason: DETAIL, owner: 'source review', approver: DETAIL, approvedAt: exceptionApproved, reviewBy: exceptionEnds,
    expiresAt: exceptionEnds, remediation: DETAIL,
  }])
  put('scan/manifest.json', {
    revision, headRevision: revision, baselineRevision: baseline, providerVersion: '2.27.7', generatedAt: scannedAt,
    milliseconds: 60_000, coverage: [{ language: 'actions', expectedFiles: 2, analysedFiles }],
  })
  put('scan/candidate/actions.sarif', sarif(findings, severity))
  put('scan/baseline/actions.sarif', sarif(0, severity))
  put('scan/receipt-actions.json', [{ commit_sha: revision, category: '/language:actions', error: '', results_count: findings }])
  return { root, remove: () => rmSync(root, { recursive: true, force: true }) }
}

/** The verdict on a made-up scan, by default an hour after it was made. */
export function judge(
  { root }: Pick<Scan, 'root'>,
  { revision = REVISION, now = '2026-12-30T11:00:00Z', trigger = 'pull_request' }: { revision?: string; now?: string; trigger?: Trigger } = {},
): StaticAnalysisRecord {
  return evaluate({
    ...readReports(join(root, 'scan'), join(root, 'policy')),
    candidate: { revision, headRevision: revision, baselineRevision: BASELINE },
    trigger, now: new Date(now),
    links: { run: 'https://example.invalid/run', codeScanning: 'https://example.invalid/restricted' },
  })
}
