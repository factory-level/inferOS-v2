import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { formatSummary } from '../../libs/static-analysis/report.ts'
import { DETAIL, judge, writeScan, type ScanOptions } from './fixtures.ts'
import { readReports } from './reports.ts'

const folders: { remove(): void }[] = []
afterEach(() => folders.splice(0).forEach((folder) => folder.remove()))
function scan(options: ScanOptions = {}) {
  const folder = writeScan(options)
  folders.push(folder)
  return folder
}

it('reads saved reports, and keeps what was found out of the record and the summary', () => {
  const record = judge(scan({ findings: 1 }))
  expect(record).toMatchObject({ status: 'failed', counts: { newBlocking: 1 }, reasons: [] })
  expect(JSON.stringify(record) + formatSummary(record)).not.toContain(DETAIL)
  expect(judge(scan())).toMatchObject({ status: 'passed', counts: { newBlocking: 0 } })
})

it.each([
  ['the scan record', 'scan/manifest.json', 'missing'],
  ['the report', 'scan/candidate/actions.sarif', 'missing'],
  ['the upstream report', 'scan/baseline/actions.sarif', 'baseline-missing'],
  ['the upload receipt', 'scan/receipt-actions.json', 'missing'],
  ['the policy', 'policy/policy.json', 'policy-invalid'],
  ['the exceptions', 'policy/exceptions.json', 'policy-invalid'],
])('gives no verdict without %s, or when it is not JSON', (_, file, reason) => {
  const folder = scan()
  writeFileSync(join(folder.root, file), '{')
  expect(judge(folder).status).toBe('incomplete')
  rmSync(join(folder.root, file))
  expect(judge(folder)).toMatchObject({ status: 'incomplete', exitCode: 2, reasons: [reason] })
  // Without the upload receipt the local report was still read, so its counts stay visible beside the reason.
  expect(judge(folder).counts === null).toBe(!file.includes('receipt'))
})

it('names a policy by its content, and never reads a language that is not a plain name', () => {
  const version = (options?: ScanOptions) => judge(scan(options)).policyVersion
  expect(version()).toBe(version())
  expect(version({ blockingSeverity: 9 })).not.toBe(version())
  const folder = scan()
  writeFileSync(join(folder.root, 'policy/policy.json'), JSON.stringify({ languages: ['../policy/x', 'actions'] }))
  expect(Object.keys(readReports(join(folder.root, 'scan'), join(folder.root, 'policy')).reports)).toEqual(['actions'])
})
