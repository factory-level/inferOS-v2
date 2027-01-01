/**
 * Receipts for security evidence. A receipt is the exact text of a FAC-555 or FAC-556 record, named by its
 * SHA-256. The freshness rules (FAC-558) get runs made only from receipts, so a verdict leads back to a record.
 */
import { z } from 'zod'
import type { Evidence } from '../../infra/dependency-evidence/evidence.ts'
import { sha256 } from '../../infra/dependency-evidence/gate.ts'
import { readJson } from '../../infra/dependency-evidence/provenance.ts'
import { exitCode, type StaticAnalysisRecord } from '../../libs/static-analysis/report.ts'
import { assess, plans, review, type Candidate, type Finding, type Run } from '../evidence-freshness/freshness.ts'

/** What a ledger stores. The ID finds an edit, but anyone can make one, so it says nothing about who wrote it. */
export interface Sealed { id: string; text: string }

const seal = (receipt: object): Sealed => {
  const text = JSON.stringify(receipt)
  return { id: sha256(text), text }
}

/** The record does not know the artifact, so whoever built it has to name it. */
export const sealStaticAnalysis = (record: StaticAnalysisRecord, artifact: string, reportedAt: Date): Sealed =>
  seal({ suite: 'FAC-555', artifact, reportedAt, record })

/** The record has no time, so whoever ran the check has to give it. */
export const sealDependencies = (record: Evidence, startedAt: Date, reportedAt: Date): Sealed =>
  seal({ suite: 'FAC-556', startedAt, reportedAt, record })

const time = z.iso.datetime().transform((value) => new Date(value))
const count = z.int().nonnegative()
/** Only a merge or a schedule fills a slot. A pull request or a run by hand is a rehearsal. */
const trigger = z.string().transform((event): Run['trigger'] =>
  event === 'push' ? 'merge' : event === 'schedule' ? 'daily' : 'manual')

const staticReceipt = z.object({
  suite: z.literal('FAC-555'),
  artifact: z.string(),
  reportedAt: time,
  record: z.object({
    status: z.enum(['passed', 'failed', 'incomplete']), exitCode: z.int(), reasons: z.array(z.string()),
    revision: z.string(), trigger, policyVersion: z.string(), owner: z.string().nullable(),
    generatedAt: time.nullable(), milliseconds: count.nullable(),
    coverage: z.array(z.object({ expectedFiles: count.nullable(), analysedFiles: count.nullable() })),
    counts: z.object({ newBlocking: count }).nullable(),
    decisions: z.array(z.object({ exceptionId: z.string(), state: z.string() })),
  }),
})
type StaticRecord = z.output<typeof staticReceipt>['record']

const dependencyReceipt = z.object({
  suite: z.literal('FAC-556'),
  startedAt: time,
  reportedAt: time,
  record: z.object({
    result: z.enum(['allowed', 'blocked', 'unavailable']), rules: z.array(z.string()),
    revision: z.string(), artifactSha256: z.string(), owner: z.string(), trigger, elapsedMs: count,
  }),
})

const receiptSchema = z.discriminatedUnion('suite', [staticReceipt, dependencyReceipt])

const DISPOSITION = { allowed: 'passed', blocked: 'failed', unavailable: 'incomplete' } as const

/** The scope of a static analysis exception. Another policy or set of exceptions needs a new review. */
export const exceptionScope = (policyVersion: string): string => `static-analysis/${policyVersion}`

/**
 * The run a receipt describes, or undefined when the text was changed or contradicts itself. With `exceptionId`
 * the run also says whether a clean and complete scan no longer needed that exception.
 */
export function openReceipt({ id, text }: Sealed, exceptionId?: string): Run | undefined {
  const receipt = sha256(text) === id ? receiptSchema.safeParse(readJson(text)).data : undefined
  if (receipt === undefined) return undefined
  const evidence = `sha256:${id}`
  if (receipt.suite === 'FAC-556') {
    const { suite, startedAt, reportedAt, record } = receipt
    if ((record.result === 'allowed') !== (record.rules.length === 0)) return undefined
    return {
      suite, evidence, startedAt, reportedAt, revision: record.revision, artifact: record.artifactSha256, owner: record.owner,
      trigger: record.trigger, elapsedMs: record.elapsedMs, disposition: DISPOSITION[record.result],
    }
  }
  const { suite, artifact, reportedAt, record } = receipt
  if (!agreesWithItself(record)) return undefined
  const unneeded = record.status === 'passed' &&
    record.decisions.some((each) => each.exceptionId === exceptionId && each.state === 'unused')
  return {
    suite, evidence, artifact, reportedAt, revision: record.revision, owner: record.owner ?? '', trigger: record.trigger,
    // A record without a time has no verdict either. The freshness rules refuse a run that took no time.
    startedAt: record.generatedAt ?? reportedAt, elapsedMs: record.milliseconds ?? 0, disposition: record.status,
    ...(unneeded && exceptionId !== undefined && {
      remediates: { finding: exceptionId, scope: exceptionScope(record.policyVersion) },
    }),
  }
}

function agreesWithItself({ status, exitCode: code, reasons, counts, coverage }: StaticRecord): boolean {
  if (code !== exitCode[status]) return false
  if (status === 'incomplete') return reasons.length > 0
  if (status === 'failed') return counts !== null && counts.newBlocking > 0
  return counts?.newBlocking === 0 && reasons.length === 0 && coverage.length > 0 &&
    coverage.every(({ expectedFiles, analysedFiles }) => expectedFiles !== null && expectedFiles > 0 && analysedFiles === expectedFiles)
}

const TRACED = plans.filter(({ suite }) => suite === 'FAC-555' || suite === 'FAC-556')

/** What the receipts say about one candidate at one time. Only the two security suites are judged. */
export function trace(candidate: Candidate, ledger: readonly Sealed[], finding: Finding, now: Date) {
  const opened = ledger.map((sealed) => ({ id: sealed.id, run: openReceipt(sealed, finding.id) }))
  const runs = opened.flatMap(({ run }) => run ?? [])
  // A dropped receipt could have been a failure, so its absence must stay visible.
  const unreadable = opened.filter(({ run }) => run === undefined).map(({ id }) => id)
  const rows = TRACED.map((plan) => assess(plan, candidate, runs, now, true))
  const owner = rows.find(({ suite }) => suite === finding.suite)
  const exception = review(finding, now, owner)
  const settled = exception === 'closed' || exception === 'accepted' || exception === 'expiring'
  const decision = rows.some(({ status }) => status === 'paused' || status === 'failed') ? 'paused'
    : unreadable.length > 0 || rows.some(({ status }) => status !== 'fresh') ? 'incomplete'
    : settled ? 'ready' : 'review'
  return {
    decision, exception, unreadable,
    closedBy: exception === 'closed' ? owner?.remediation?.evidence ?? null : null,
    suites: rows.map(({ suite, status, next, expiresAt, records, verified }) => ({
      suite, status, next, expiresAt,
      receipt: (verified ?? records.findLast((run) => run.trigger !== 'manual' && run.disposition === status))?.evidence ?? null,
    })),
    receipts: runs.filter(({ reportedAt }) => reportedAt <= now).map(({ evidence }) => evidence),
  } as const
}
