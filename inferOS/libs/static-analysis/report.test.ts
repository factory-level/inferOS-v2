import { expect, it } from 'vitest'
import { evaluate, exitCode, formatSummary, type Input, type Reports } from './report.ts'

// Every report here is made up. The dates are fixed, so no result depends on the day it runs.

const MERGE = '1'.repeat(40)
const HEAD = '2'.repeat(40)
const UPSTREAM = '3'.repeat(40)
const OTHER = '9'.repeat(40)
const JS = 'javascript-typescript'

/** Good enough to tell keys apart in a test. The real caller uses SHA-256. */
function digest(text: string): string {
  let value = 7
  for (const character of text) value = (value * 31 + character.charCodeAt(0)) % 4_294_967_291
  return value.toString(16).padStart(64, '0')
}

interface Planted { rule?: string; path?: string; hash?: string; suppressed?: boolean }

/** `js/high` scores 8.8, `js/medium` 5.0, and `js/broken` is an error without a score. */
const RULES = [
  { id: 'js/high', properties: { 'security-severity': '8.8' }, defaultConfiguration: { level: 'warning' } },
  { id: 'js/limit', properties: { 'security-severity': '7.0' } },
  { id: 'js/medium', properties: { 'security-severity': '5.0' }, defaultConfiguration: { level: 'error' } },
  { id: 'js/broken', defaultConfiguration: { level: 'error' } },
  { id: 'js/style' },
]

const result = ({ rule = 'js/high', path = 'packages/a.ts', hash = 'h1:1', suppressed = false }: Planted) => ({
  ruleId: rule,
  message: { text: 'made-up finding' },
  locations: [{ physicalLocation: { artifactLocation: { uri: path }, region: { startLine: 3 } } }],
  partialFingerprints: { primaryLocationLineHash: hash },
  ...(suppressed ? { suppressions: [{ kind: 'inSource' }] } : {}),
})

const sarif = (...found: Planted[]) => ({
  version: '2.1.0',
  runs: [{ tool: { driver: { name: 'CodeQL', semanticVersion: '2.27.7', rules: RULES } }, results: found.map(result) }],
})

const receipt = (count: number, change: object = {}) => [{
  commit_sha: MERGE, category: `/language:${JS}`, created_at: '2026-12-30T10:05:00Z', error: '', results_count: count,
  tool: { name: 'CodeQL', version: '2.27.7' }, ...change,
}]

/** The three files of one language, with a receipt that agrees with the scan. */
const reports = (found: Planted[], inherited: Planted[] = []): Reports =>
  ({ candidate: sarif(...found), baseline: sarif(...inherited), receipt: receipt(found.length) })

const manifest = {
  revision: MERGE, headRevision: HEAD, baselineRevision: UPSTREAM, providerVersion: '2.27.7',
  generatedAt: '2026-12-30T10:00:00Z', milliseconds: 1234,
  coverage: [{ language: JS, expectedFiles: 40, analysedFiles: 40 }],
}
const policy = { owner: 'example-owner', blockingSeverity: 7, maxAgeHours: 192, languages: [JS] }

const exception = {
  id: 'SA-1', key: digest('["js/high","packages/a.ts","h1:1"]'), alert: 12, reason: 'made up', owner: 'example-owner',
  approver: 'example-approver', approvedAt: '2026-12-01T00:00:00Z', reviewBy: '2027-01-15T00:00:00Z',
  expiresAt: '2027-02-01T00:00:00Z', remediation: 'made up',
}

const run = (language: Reports, change: Partial<Input> = {}) => evaluate({
  candidate: { revision: MERGE, headRevision: HEAD, baselineRevision: UPSTREAM },
  trigger: 'pull_request',
  now: new Date('2026-12-30T11:00:00Z'),
  policy, exceptions: [], policyVersion: 'a'.repeat(64),
  manifest, reports: { [JS]: language },
  digest,
  links: { run: 'https://github.com/example/repo/actions/runs/1', codeScanning: 'https://github.com/example/repo/security/code-scanning' },
  ...change,
})

const NONE = { newBlocking: 0, newAdvisory: 0, inherited: 0, excepted: 0, expiredExceptions: 0 }

it('passes a complete clean report and records where it came from', () => {
  expect(run(reports([]))).toEqual({
    schemaVersion: 1, check: 'inferOS-workflow-11-static-analysis', status: 'passed', exitCode: 0, reasons: [],
    revision: MERGE, headRevision: HEAD, baselineRevision: UPSTREAM, trigger: 'pull_request',
    provider: { name: 'CodeQL', version: '2.27.7' }, policyVersion: 'a'.repeat(64), owner: 'example-owner',
    generatedAt: '2026-12-30T10:00:00.000Z', expiresAt: '2027-01-07T10:00:00.000Z', evaluatedAt: '2026-12-30T11:00:00.000Z',
    milliseconds: 1234, coverage: [{ language: JS, expectedFiles: 40, analysedFiles: 40 }], counts: NONE, decisions: [],
    links: {
      run: 'https://github.com/example/repo/actions/runs/1',
      codeScanning: 'https://github.com/example/repo/security/code-scanning',
    },
  })
})

it('blocks a new severe finding, and passes once it is fixed', () => {
  const blocked = run(reports([{}]))
  expect(blocked).toMatchObject({ status: 'failed', exitCode: 1, reasons: [], counts: { ...NONE, newBlocking: 1 } })
  expect(run(reports([]))).toMatchObject({ status: 'passed', exitCode: 0, counts: NONE })
})

it.each([
  ['a score at the limit', 'js/limit', 'failed'],
  ['an error without a score', 'js/broken', 'failed'],
  ['a score below the limit, whatever its level', 'js/medium', 'passed'],
  ['a warning without a score', 'js/style', 'passed'],
])('judges %s', (_, rule, status) => {
  const blocks = status === 'failed'
  expect(run(reports([{ rule }]))).toMatchObject({
    status, counts: { ...NONE, newBlocking: blocks ? 1 : 0, newAdvisory: blocks ? 0 : 1 },
  })
})

it('takes the limit from the policy', () => {
  expect(run(reports([{ rule: 'js/medium' }]), { policy: { ...policy, blockingSeverity: 5 } }).status).toBe('failed')
  expect(run(reports([{ rule: 'js/high' }]), { policy: { ...policy, blockingSeverity: 9 } }).status).toBe('passed')
})

it('does not block what upstream already had', () => {
  expect(run(reports([{}], [{}]))).toMatchObject({ status: 'passed', counts: { ...NONE, inherited: 1 } })
})

it.each([
  ['a second copy of an inherited finding', [{}, {}]],
  ['the same finding in another file', [{}, { path: 'packages/b.ts' }]],
  ['another rule on the same line', [{}, { rule: 'js/limit' }]],
])('blocks %s', (_, found) => {
  expect(run(reports(found, [{}]))).toMatchObject({ status: 'failed', counts: { ...NONE, newBlocking: 1, inherited: 1 } })
})

it('counts a finding that a source comment suppresses', () => {
  expect(run(reports([{ suppressed: true }]))).toMatchObject({ status: 'failed', counts: { newBlocking: 1 } })
})

it('lets a reviewed exception through until the moment it expires', () => {
  const at = (now: string) => run(reports([{}]), {
    exceptions: [exception], now: new Date(now), policy: { ...policy, maxAgeHours: 10_000 },
  })
  expect(at('2027-01-31T23:59:59Z')).toMatchObject({
    status: 'passed', counts: { ...NONE, excepted: 1 },
    decisions: [{ exceptionId: 'SA-1', state: 'active', expiresAt: '2027-02-01T00:00:00.000Z' }],
  })
  expect(at('2027-02-01T00:00:00Z')).toMatchObject({
    status: 'failed', counts: { ...NONE, newBlocking: 1, expiredExceptions: 1 }, decisions: [{ state: 'expired' }],
  })
})

it('covers one finding per exception', () => {
  const second = { ...exception, id: 'SA-2', key: digest('["js/high","packages/b.ts","h1:1"]') }
  expect(run(reports([{}, { path: 'packages/b.ts' }]), { exceptions: [exception, second] }))
    .toMatchObject({ status: 'passed', counts: { ...NONE, excepted: 2 } })
  expect(run(reports([{}, {}]), { exceptions: [exception] })).toMatchObject({
    status: 'failed', counts: { ...NONE, newBlocking: 1, excepted: 1 },
  })
  expect(run(reports([]), { exceptions: [exception] })).toMatchObject({ status: 'passed', decisions: [{ state: 'unused' }] })
})

const candidate = { revision: MERGE, headRevision: HEAD, baselineRevision: UPSTREAM }
it.each<[string, string, Partial<Input>]>([
  ['another merge revision', 'wrong-revision', { candidate: { ...candidate, revision: OTHER } }],
  ['another head revision', 'wrong-revision', { candidate: { ...candidate, headRevision: OTHER } }],
  ['another upstream commit', 'baseline-missing', { candidate: { ...candidate, baselineRevision: OTHER } }],
  ['no scan', 'missing', { manifest: undefined }],
  ['a scan record that is not one', 'unreadable', { manifest: { revision: MERGE } }],
  ['a scan from the future', 'unreadable', { now: new Date('2026-12-30T09:59:59Z') }],
  ['a report at its age limit', 'expired', { now: new Date('2027-01-07T10:00:00Z') }],
  ['no owner', 'policy-invalid', { policy: { ...policy, owner: null } }],
  ['a policy without languages', 'policy-invalid', { policy: { ...policy, languages: [] } }],
  ['two exceptions for one finding', 'policy-invalid', { exceptions: [exception, { ...exception, id: 'SA-2' }] }],
  ['two exceptions with one ID', 'policy-invalid', { exceptions: [exception, { ...exception, key: 'b'.repeat(64) }] }],
  ['a language listed twice', 'policy-invalid', { policy: { ...policy, languages: [JS, JS] } }],
  ['an exception that ends before its approval', 'policy-invalid', {
    exceptions: [{ ...exception, reviewBy: '2026-11-01T00:00:00Z', expiresAt: '2026-11-02T00:00:00Z' }],
  }],
  ['an exception reviewed after its end', 'policy-invalid', { exceptions: [{ ...exception, reviewBy: '2027-02-02T00:00:00Z' }] }],
  ['a blank approver', 'policy-invalid', { exceptions: [{ ...exception, approver: ' ' }] }],
  ['a tool version with other text', 'unreadable', { manifest: { ...manifest, providerVersion: 'text 2.27.7' } }],
  ['an exception without an end', 'policy-invalid', { exceptions: [{ ...exception, expiresAt: undefined }] }],
  ['an exception approved in the future', 'policy-invalid', { exceptions: [{ ...exception, approvedAt: '2027-01-01T00:00:00Z' }] }],
])('gives no verdict and no counts for %s', (_, reason, change) => {
  // A severe finding is planted: evidence we cannot use must not be reported as a finding either.
  expect(run(reports([{}]), change)).toMatchObject({ status: 'incomplete', exitCode: 2, reasons: [reason], counts: null })
  expect(run(reports([]), change)).toMatchObject({ status: 'incomplete', exitCode: 2, reasons: [reason], counts: null })
})

const clean = reports([])
const failedRun = { version: '2.1.0', runs: [{ ...sarif().runs[0], invocations: [{ executionSuccessful: false }] }] }
const withoutResults = { version: '2.1.0', runs: [{ tool: sarif().runs[0]?.tool }] }
const unknownRule = sarif({ rule: 'js/not-listed' })
const noSeverity: unknown = JSON.parse(JSON.stringify(sarif({})).replace('"8.8"', '""'))
const otherVersion: unknown = JSON.parse(JSON.stringify(sarif()).replace('2.27.7', '2.27.6'))
const otherTool = { version: '2.1.0', runs: [{ tool: { driver: { name: 'Other', semanticVersion: '2.27.7' } }, results: [] }] }
it.each<[string, string, Reports]>([
  ['no report', 'missing', { ...clean, candidate: undefined }],
  ['a damaged report', 'unreadable', { ...clean, candidate: 'not SARIF' }],
  ['a report without results', 'unreadable', { ...clean, candidate: withoutResults }],
  ['a finding of an unknown rule', 'unreadable', { ...clean, candidate: unknownRule }],
  ['an empty severity', 'unreadable', { ...clean, candidate: noSeverity }],
  ['a report of another tool', 'unreadable', { ...clean, candidate: otherTool }],
  ['a report of another version', 'unreadable', { ...clean, candidate: otherVersion }],
  ['a scan that failed', 'provider-error', { ...clean, candidate: failedRun }],
  ['no upstream report', 'baseline-missing', { ...clean, baseline: undefined }],
  ['a damaged upstream report', 'baseline-missing', { ...clean, baseline: failedRun }],
  ['no receipt from GitHub', 'missing', { ...clean, receipt: undefined }],
  ['an empty receipt', 'missing', { ...clean, receipt: [] }],
  ['a damaged receipt', 'unreadable', { ...clean, receipt: { message: 'Not Found' } }],
  ['a receipt for another revision', 'wrong-revision', { ...clean, receipt: receipt(0, { commit_sha: OTHER }) }],
  ['a receipt for another language', 'unreadable', { ...clean, receipt: receipt(0, { category: '/language:actions' }) }],
  ['two receipts', 'unreadable', { ...clean, receipt: [...receipt(0), ...receipt(0)] }],
  ['an upload GitHub refused', 'provider-error', { ...clean, receipt: receipt(0, { error: 'made up' }) }],
  ['a receipt with another count', 'count-mismatch', { ...clean, receipt: receipt(1) }],
])('gives no verdict for %s', (_, reason, language) => {
  expect(run(language)).toMatchObject({ status: 'incomplete', exitCode: 2, reasons: [reason] })
})

it.each([
  ['a file that was not analysed', { expectedFiles: 40, analysedFiles: 39 }],
  ['nothing to analyse', { expectedFiles: 0, analysedFiles: 0 }],
])('gives no verdict for %s', (_, files) => {
  const coverage = [{ language: JS, ...files }]
  expect(run(clean, { manifest: { ...manifest, coverage } }))
    .toMatchObject({ status: 'incomplete', reasons: ['incomplete-coverage'], coverage })
})

it('counts nothing when the finding cannot be tied to the revision', () => {
  const found = reports([{}])
  expect(run({ ...found, candidate: undefined }).counts).toBeNull()
  expect(run({ ...found, baseline: undefined }).counts).toBeNull()
  expect(run({ ...found, receipt: receipt(1, { commit_sha: OTHER }) }))
    .toMatchObject({ status: 'incomplete', reasons: ['wrong-revision'], counts: null })
  expect(run(found, { manifest: { ...manifest, coverage: [] } }))
    .toMatchObject({ status: 'incomplete', reasons: ['missing'], counts: null })
  expect(run(found, { policy: null, exceptions: [exception] }).decisions).toEqual([])
  expect(run(found, { manifest: undefined, exceptions: [exception] }).decisions).toMatchObject([{ state: 'not-evaluated' }])
})

it('does not let a matching receipt excuse a scan of another revision', () => {
  const language = { ...clean, receipt: receipt(0, { commit_sha: OTHER }) }
  expect(run(language, { candidate: { ...candidate, revision: OTHER } })).toMatchObject({ status: 'incomplete', reasons: ['wrong-revision'] })
})

it('reads the other shapes CodeQL may write', () => {
  const [first] = sarif({}).runs
  const shaped = {
    version: '2.1.0',
    runs: [{
      ...first, invocations: [{ executionSuccessful: true }],
      tool: { driver: { name: 'CodeQL', version: '2.27.7' }, extensions: [{ rules: RULES }] },
      results: first?.results.map((each) => ({ ...each, locations: [...each.locations, ...each.locations] })),
    }],
  }
  expect(run({ ...clean, candidate: shaped, receipt: receipt(1) })).toMatchObject({ status: 'failed', reasons: [], counts: { newBlocking: 1 } })
})

it('needs a report for every language of the policy', () => {
  const both = { ...policy, languages: [JS, 'actions'] }
  expect(run(clean, { policy: both })).toMatchObject({
    status: 'incomplete', reasons: ['missing'], coverage: [{ language: JS }, { language: 'actions', expectedFiles: null }],
  })
  // A real violation in one language still blocks as one, and the gap stays visible.
  const failed = run(reports([{}]), { policy: both, exceptions: [{ ...exception, key: 'b'.repeat(64) }] })
  expect(failed).toMatchObject({ status: 'failed', exitCode: 1, reasons: ['missing'], decisions: [{ state: 'not-evaluated' }] })
})

it('publishes nothing about where or what a finding is', () => {
  const secret = 'planted-detail'
  const found = { rule: 'js/high', path: `packages/${secret}.ts`, hash: `${secret}:1` }
  const report = sarif(found)
  const text = JSON.stringify(report).replaceAll('made-up finding', secret).replaceAll('js/high', `js/${secret}`)
  const candidate: unknown = JSON.parse(text)
  const language = { candidate, baseline: sarif(), receipt: receipt(1, { error: secret }) }
  const exceptions = [{ ...exception, reason: secret, remediation: secret }]
  const record = run(language, { exceptions })
  expect(record.counts).toMatchObject({ newBlocking: 1 })
  expect(JSON.stringify(record) + formatSummary(record)).not.toContain(secret)
})

it('summarizes a failure for a public page', () => {
  const record = run(reports([{}, { rule: 'js/style' }, { rule: 'js/limit' }], [{ rule: 'js/limit' }]), { exceptions: [{ ...exception, key: 'b'.repeat(64) }] })
  expect(formatSummary(record)).toBe(`## Static analysis: FAIL

| Findings | Count |
| -- | -- |
| New, blocking | 1 |
| New, advisory | 1 |
| Already in upstream | 1 |
| Covered by a reviewed exception | 0 |
| Exception expired | 0 |

| Language | Files analysed | Files expected |
| -- | -- | -- |
| javascript-typescript | 40 | 40 |

- Exception SA-1: unused, expires 2027-02-01T00:00:00.000Z

- Scanned revision \`${MERGE}\`, branch head \`${HEAD}\`
- Compared with upstream \`${UPSTREAM}\`
- CodeQL 2.27.7, policy \`aaaaaaaaaaaa\`, owner example-owner
- Scanned 2026-12-30T10:00:00.000Z in 1.2 s, valid until 2027-01-07T10:00:00.000Z
- [This run](https://github.com/example/repo/actions/runs/1) and [details in code scanning](https://github.com/example/repo/security/code-scanning)
`)
})

it('never shows a missing verdict as a pass or a zero', () => {
  expect(formatSummary(run(clean))).toContain('## Static analysis: pass\n\n| Findings')
  const missing = formatSummary(run(clean, { manifest: undefined }))
  expect(missing).toContain('## Static analysis: NOT RUN\n\n- no scan or upload receipt was found\n\n| Findings')
  expect(missing).toContain('| New, blocking | unknown |')
  expect(missing).toContain('| javascript-typescript | unknown | unknown |')
  expect(missing).toContain('in unknown time')
})

it('uses the exit codes of every other check', () => {
  expect(exitCode).toEqual({ passed: 0, failed: 1, incomplete: 2 })
})
