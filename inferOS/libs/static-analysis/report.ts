/**
 * Whether a static analysis report lets one revision through. Pure rules: the caller runs the scan,
 * reads the files and supplies the clock. See docs/security-evidence.md.
 */

import { z } from 'zod'

const CHECK = 'inferOS-workflow-11-static-analysis'
const PROVIDER = 'CodeQL'

/** As in every other check. Only `passed` lets work continue. */
export const exitCode = { passed: 0, failed: 1, incomplete: 2 } as const
export type Status = keyof typeof exitCode

/** Why there is no full verdict, in words fit for a public summary. */
const REASONS = {
  missing: 'no scan or upload receipt was found',
  unreadable: 'a report is damaged or not what was expected',
  'provider-error': 'CodeQL or GitHub reported an error',
  'wrong-revision': 'a report is for another revision',
  expired: 'the report is too old',
  'incomplete-coverage': 'some files were not analysed',
  'count-mismatch': 'GitHub received another number of findings',
  'baseline-missing': 'there is no usable report for the pinned upstream commit',
  'policy-invalid': 'the policy or its exceptions are not valid',
} as const
export type Reason = keyof typeof REASONS

export interface Counts {
  newBlocking: number
  newAdvisory: number
  inherited: number
  excepted: number
  /** Findings whose exception ran out. They are also counted as new. */
  expiredExceptions: number
}

export interface Coverage {
  language: string
  /** Null when the scan did not say. */
  expectedFiles: number | null
  analysedFiles: number | null
}

export interface ExceptionDecision {
  exceptionId: string
  /** `not-evaluated` when a report is missing, so nobody can tell whether it still applies. */
  state: 'active' | 'expired' | 'unused' | 'not-evaluated'
  expiresAt: string
}

/** The commits a report has to be about. */
export interface Candidate {
  /** The commit that was scanned. For a pull request, GitHub's merge of it into its base. */
  revision: string
  /** The last commit of the branch itself. */
  headRevision: string
  /** The pinned upstream commit. */
  baselineRevision: string
}

/** The result. It names no rule, file or message, so it may be public. */
export interface StaticAnalysisRecord extends Candidate {
  schemaVersion: 1
  check: typeof CHECK
  status: Status
  exitCode: 0 | 1 | 2
  /** Empty unless some evidence is missing. A failed record can have some too. */
  reasons: Reason[]
  trigger: Trigger
  provider: { name: typeof PROVIDER; version: string | null }
  policyVersion: string
  owner: string | null
  generatedAt: string | null
  expiresAt: string | null
  evaluatedAt: string
  /** How long the scan took. Null when the scan did not say. */
  milliseconds: number | null
  coverage: Coverage[]
  /** Null when no report could be used. With `reasons`, they cover only the reports that could. */
  counts: Counts | null
  decisions: ExceptionDecision[]
  links: { run: string; codeScanning: string }
}

export type Trigger = 'pull_request' | 'push' | 'schedule' | 'workflow_dispatch'

/** The parsed files of one language. Undefined means that there is no file. */
export interface Reports {
  /** SARIF for the candidate. */
  candidate: unknown
  /** SARIF for the pinned upstream commit. */
  baseline: unknown
  /** What GitHub's code scanning API says about the upload. */
  receipt: unknown
}

export interface Input {
  candidate: Candidate
  trigger: Trigger
  now: Date
  policy: unknown
  exceptions: unknown
  /** SHA-256 of the policy and its exceptions. */
  policyVersion: string
  /** What the scan recorded about itself. */
  manifest: unknown
  reports: Readonly<Record<string, Reports>>
  /** SHA-256 as lowercase hex. */
  digest: (text: string) => string
  links: StaticAnalysisRecord['links']
}

const commit = z.string().regex(/^[0-9a-f]{40}$/)
const version = z.string().regex(/^\d+\.\d+\.\d+$/)
const count = z.int().nonnegative()
const text = z.string().trim().min(1)
const time = z.iso.datetime({ offset: true }).transform((value) => new Date(value))

const policySchema = z.strictObject({
  owner: text,
  /** A new finding with this `security-severity` or more blocks. */
  blockingSeverity: z.number().positive().max(10),
  maxAgeHours: z.number().positive(),
  languages: z.array(z.string().regex(/^[a-z-]+$/)).min(1),
})
type Policy = z.output<typeof policySchema>

const exceptionSchema = z.strictObject({
  id: z.string().regex(/^SA-\d+$/),
  key: z.string().regex(/^[0-9a-f]{64}$/),
  /** The number of the alert in GitHub code scanning. */
  alert: z.int().positive(),
  reason: text,
  owner: text,
  approver: text,
  approvedAt: time,
  reviewBy: time,
  expiresAt: time,
  remediation: text,
})
type Exception = z.output<typeof exceptionSchema>

const manifestSchema = z.object({
  revision: commit,
  headRevision: commit,
  baselineRevision: commit,
  providerVersion: version,
  /** When the scan started. */
  generatedAt: time,
  milliseconds: count,
  coverage: z.array(z.object({ language: z.string(), expectedFiles: count, analysedFiles: count })),
})
type Manifest = z.output<typeof manifestSchema>

const rulesSchema = z.array(z.object({
  id: z.string(),
  // SARIF holds this number as text.
  properties: z.object({ 'security-severity': z.string().regex(/^\d+(\.\d+)?$/).transform(Number).optional() }).optional(),
  defaultConfiguration: z.object({ level: z.string().optional() }).optional(),
})).default([])

const sarifSchema = z.object({
  version: z.literal('2.1.0'),
  runs: z.array(z.object({
    tool: z.object({
      driver: z.object({
        name: z.literal(PROVIDER), semanticVersion: version.optional(), version: version.optional(), rules: rulesSchema,
      }),
      extensions: z.array(z.object({ rules: rulesSchema })).default([]),
    }),
    invocations: z.array(z.object({ executionSuccessful: z.boolean() })).default([]),
    // `suppressions` is left out on purpose: a comment in the code cannot stand in for a review.
    results: z.array(z.object({
      ruleId: z.string(),
      level: z.string().optional(),
      locations: z.array(z.object({
        physicalLocation: z.object({ artifactLocation: z.object({ uri: text }) }),
      })).min(1),
      partialFingerprints: z.object({ primaryLocationLineHash: text }),
    })),
  })).min(1),
})

const receiptSchema = z.array(z.object({
  commit_sha: commit, category: z.string(), error: z.string(), results_count: count,
}))

interface Finding { key: string; blocks: boolean }

type Reading<Value> = { value: Value } | { reason: Reason }

/** Decides on the candidate from what the scan left behind. Never throws for bad evidence. */
export function evaluate(input: Input): StaticAnalysisRecord {
  const policy = readPolicy(input)
  const manifest = manifestSchema.safeParse(input.manifest).data
  const judged = judge(input, policy, manifest)
  const expiresAt = policy && manifest && expiry(manifest, policy.policy)
  return {
    schemaVersion: 1,
    check: CHECK,
    status: judged.status,
    exitCode: exitCode[judged.status],
    reasons: judged.reasons,
    revision: input.candidate.revision,
    headRevision: input.candidate.headRevision,
    baselineRevision: input.candidate.baselineRevision,
    trigger: input.trigger,
    provider: { name: PROVIDER, version: manifest?.providerVersion ?? null },
    policyVersion: input.policyVersion,
    owner: policy?.policy.owner ?? null,
    generatedAt: manifest?.generatedAt.toISOString() ?? null,
    expiresAt: expiresAt?.toISOString() ?? null,
    evaluatedAt: input.now.toISOString(),
    milliseconds: manifest?.milliseconds ?? null,
    coverage: (policy?.policy.languages ?? []).map((language) => coverageOf(manifest, language)),
    counts: judged.counts,
    decisions: judged.decisions,
    links: input.links,
  }
}

type Judgement = Pick<StaticAnalysisRecord, 'status' | 'reasons' | 'counts' | 'decisions'>

function judge(
  input: Input, rules: { policy: Policy; exceptions: Exception[] } | undefined, manifest: Manifest | undefined,
): Judgement {
  const without = (reason: Reason): Judgement => ({
    status: 'incomplete', reasons: [reason], counts: null,
    decisions: (rules?.exceptions ?? []).map((exception) => describe(exception, 'not-evaluated')),
  })
  if (rules === undefined) return without('policy-invalid')
  if (input.manifest === undefined) return without('missing')
  if (manifest === undefined) return without('unreadable')
  const unusable = findUnusable(input, manifest, rules.policy)
  if (unusable !== undefined) return without(unusable)

  const reasons = new Set<Reason>()
  const counts: Counts = { newBlocking: 0, newAdvisory: 0, inherited: 0, excepted: 0, expiredExceptions: 0 }
  const matched = new Set<Exception>()
  let usable = 0
  for (const language of rules.policy.languages) {
    const { expectedFiles, analysedFiles } = coverageOf(manifest, language)
    if (expectedFiles === null || analysedFiles === null) {
      reasons.add('missing')
      continue
    }
    if (expectedFiles === 0 || analysedFiles < expectedFiles) reasons.add('incomplete-coverage')
    const reading = readLanguage(input, manifest, rules.policy, language)
    reading.reasons.forEach((reason) => reasons.add(reason))
    if (reading.findings === undefined) continue
    usable++
    sort(reading.findings, rules.exceptions, input.now, counts, matched)
  }

  const complete = usable === rules.policy.languages.length
  return {
    status: counts.newBlocking > 0 ? 'failed' : reasons.size > 0 ? 'incomplete' : 'passed',
    reasons: [...reasons],
    counts: usable > 0 ? counts : null,
    decisions: rules.exceptions.map((exception) => {
      if (!matched.has(exception)) return describe(exception, complete ? 'unused' : 'not-evaluated')
      return describe(exception, exception.expiresAt > input.now ? 'active' : 'expired')
    }),
  }
}

/** Why the scan as a whole says nothing about this candidate. */
function findUnusable({ candidate, now }: Input, manifest: Manifest, policy: Policy): Reason | undefined {
  if (manifest.revision !== candidate.revision || manifest.headRevision !== candidate.headRevision) return 'wrong-revision'
  if (manifest.baselineRevision !== candidate.baselineRevision) return 'baseline-missing'
  if (manifest.generatedAt > now) return 'unreadable'
  return expiry(manifest, policy) > now ? undefined : 'expired'
}

const expiry = ({ generatedAt }: Manifest, { maxAgeHours }: Policy) =>
  new Date(generatedAt.getTime() + maxAgeHours * 3_600_000)

const coverageOf = (manifest: Manifest | undefined, language: string): Coverage => {
  const found = manifest?.coverage.find((each) => each.language === language)
  return { language, expectedFiles: found?.expectedFiles ?? null, analysedFiles: found?.analysedFiles ?? null }
}

function readPolicy(input: Input): { policy: Policy; exceptions: Exception[] } | undefined {
  const policy = policySchema.safeParse(input.policy)
  const exceptions = z.array(exceptionSchema).safeParse(input.exceptions)
  if (!policy.success || !exceptions.success) return undefined
  const entries = exceptions.data
  const unique = (values: readonly string[]) => new Set(values).size === values.length
  const valid = unique(policy.data.languages) && unique(entries.map(({ id }) => id)) && unique(entries.map(({ key }) => key))
    && entries.every(({ approvedAt, reviewBy, expiresAt }) =>
      approvedAt <= input.now && approvedAt < expiresAt && reviewBy <= expiresAt)
  return valid ? { policy: policy.data, exceptions: entries } : undefined
}

interface LanguageReading {
  reasons: Reason[]
  /** Undefined when the reports cannot be compared. */
  findings?: { candidate: Finding[]; inherited: Finding[] }
}

function readLanguage(input: Input, manifest: Manifest, policy: Policy, language: string): LanguageReading {
  const reports = input.reports[language]
  const read = (report: unknown) => readSarif(report, manifest.providerVersion, policy, input.digest)
  const candidate = read(reports?.candidate)
  if ('reason' in candidate) return { reasons: [candidate.reason] }
  const baseline = read(reports?.baseline)
  if ('reason' in baseline) return { reasons: ['baseline-missing'] }
  const problem = checkReceipt(reports?.receipt, input.candidate.revision, language, candidate.value.length)
  if (problem === 'wrong-revision') return { reasons: [problem] }
  return {
    reasons: problem === undefined ? [] : [problem],
    findings: { candidate: candidate.value, inherited: baseline.value },
  }
}

function readSarif(report: unknown, expected: string, policy: Policy, digest: Input['digest']): Reading<Finding[]> {
  if (report === undefined) return { reason: 'missing' }
  const sarif = sarifSchema.safeParse(report)
  if (!sarif.success) return { reason: 'unreadable' }
  const findings: Finding[] = []
  for (const { tool, invocations, results } of sarif.data.runs) {
    if ((tool.driver.semanticVersion ?? tool.driver.version) !== expected) return { reason: 'unreadable' }
    if (invocations.some(({ executionSuccessful }) => !executionSuccessful)) return { reason: 'provider-error' }
    const rules = [tool.driver, ...tool.extensions].flatMap((part) => part.rules)
    for (const { ruleId, level, locations, partialFingerprints } of results) {
      const rule = rules.find(({ id }) => id === ruleId)
      // Without its rule, nobody can say how severe a finding is.
      if (rule === undefined) return { reason: 'unreadable' }
      const severity = rule.properties?.['security-severity']
      findings.push({
        key: digest(JSON.stringify([
          ruleId, locations[0]?.physicalLocation.artifactLocation.uri, partialFingerprints.primaryLocationLineHash,
        ])),
        blocks: severity === undefined
          ? (level ?? rule.defaultConfiguration?.level) === 'error'
          : severity >= policy.blockingSeverity,
      })
    }
  }
  return { value: findings }
}

/** Compares GitHub's own record of the upload with the local report. */
function checkReceipt(receipt: unknown, revision: string, language: string, found: number): Reason | undefined {
  if (receipt === undefined) return 'missing'
  const analyses = receiptSchema.safeParse(receipt)
  if (!analyses.success) return 'unreadable'
  const [analysis, ...others] = analyses.data
  if (analysis === undefined) return 'missing'
  if (others.length > 0 || analysis.category !== `/language:${language}`) return 'unreadable'
  if (analysis.commit_sha !== revision) return 'wrong-revision'
  if (analysis.error !== '') return 'provider-error'
  return analysis.results_count === found ? undefined : 'count-mismatch'
}

/** Adds each finding to one count. An inherited finding or an exception covers a single occurrence. */
function sort(
  { candidate, inherited }: { candidate: Finding[]; inherited: Finding[] },
  exceptions: readonly Exception[], now: Date, counts: Counts, matched: Set<Exception>,
): void {
  const known = inherited.map(({ key }) => key)
  for (const { key, blocks } of candidate) {
    const index = known.indexOf(key)
    if (index >= 0) {
      known.splice(index, 1)
      counts.inherited++
      continue
    }
    const exception = exceptions.find((each) => each.key === key && !matched.has(each))
    if (exception !== undefined) {
      matched.add(exception)
      if (exception.expiresAt > now) {
        counts.excepted++
        continue
      }
      counts.expiredExceptions++
    }
    if (blocks) counts.newBlocking++
    else counts.newAdvisory++
  }
}

const describe = ({ id, expiresAt }: Exception, state: ExceptionDecision['state']): ExceptionDecision =>
  ({ exceptionId: id, state, expiresAt: expiresAt.toISOString() })

const LABEL: Record<Status, string> = { passed: 'pass', failed: 'FAIL', incomplete: 'NOT RUN' }

const seconds = (milliseconds: number | null) =>
  milliseconds === null ? 'unknown time' : `${(milliseconds / 1000).toFixed(1)} s`

/** The summary for the CI run, made only from the public record. */
export function formatSummary(record: StaticAnalysisRecord): string {
  const { counts, provider, reasons } = record
  const show = (value: string | number | null | undefined) => value ?? 'unknown'
  return `${[
    `## Static analysis: ${LABEL[record.status]}`,
    '',
    ...reasons.map((reason) => `- ${REASONS[reason]}`),
    ...(reasons.length > 0 ? [''] : []),
    '| Findings | Count |',
    '| -- | -- |',
    `| New, blocking | ${show(counts?.newBlocking)} |`,
    `| New, advisory | ${show(counts?.newAdvisory)} |`,
    `| Already in upstream | ${show(counts?.inherited)} |`,
    `| Covered by a reviewed exception | ${show(counts?.excepted)} |`,
    `| Exception expired | ${show(counts?.expiredExceptions)} |`,
    '',
    '| Language | Files analysed | Files expected |',
    '| -- | -- | -- |',
    ...record.coverage.map((each) => `| ${each.language} | ${show(each.analysedFiles)} | ${show(each.expectedFiles)} |`),
    '',
    ...record.decisions.map((each) => `- Exception ${each.exceptionId}: ${each.state}, expires ${each.expiresAt}`),
    ...(record.decisions.length > 0 ? [''] : []),
    `- Scanned revision \`${record.revision}\`, branch head \`${record.headRevision}\``,
    `- Compared with upstream \`${record.baselineRevision}\``,
    `- ${provider.name} ${show(provider.version)}, policy \`${record.policyVersion.slice(0, 12)}\`, owner ${show(record.owner)}`,
    `- Scanned ${show(record.generatedAt)} in ${seconds(record.milliseconds)}, valid until ${show(record.expiresAt)}`,
    `- [This run](${record.links.run}) and [details in code scanning](${record.links.codeScanning})`,
  ].join('\n')}\n`
}
