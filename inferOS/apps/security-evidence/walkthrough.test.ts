import { expect, it, vi } from 'vitest'
import { DETAIL } from '../../infra/static-analysis/fixtures.ts'
import { runReports, runTimeline, statusOf } from './walkthrough.ts'

vi.setConfig({ testTimeout: 30_000 })

it('keeps clean, blocking, advisory, expired, incomplete, unavailable and foreign reports apart', () => {
  const rows = runReports()
  expect(rows.map(({ step, observed, reasons }) => [step, observed, reasons.join(' ')])).toEqual([
    ['clean report', 'passed', ''],
    ['new blocking finding', 'failed', ''],
    ['new advisory finding', 'passed', ''],
    ['finding under a reviewed exception', 'passed', ''],
    ['the same finding after the exception ends', 'failed', ''],
    ['report past its age limit', 'incomplete', 'expired'],
    ['a file was not analysed', 'incomplete', 'incomplete-coverage'],
    ['report for another revision', 'incomplete', 'wrong-revision'],
    ['report never arrived', 'incomplete', 'missing'],
    ['fixed and scanned again', 'passed', ''],
  ])
  expect(JSON.stringify(rows)).not.toContain(DETAIL)
  expect(statusOf(rows)).toBe(0)
  const [first] = rows
  if (!first) throw new Error('no rows')
  expect(statusOf([{ ...first, observed: 'failed' }])).toBe(1)
  expect(statusOf([])).toBe(2)
})

it('follows one candidate through missing, failed and expired evidence to a repair, each tied to a receipt', () => {
  const rows = runTimeline()
  expect(rows.map(({ step, observed, exception, suites }) => [step, observed, exception, ...suites.map(({ status }) => status)])).toEqual([
    ['merged', 'ready', 'accepted', 'fresh', 'fresh'],
    ['static report missing', 'incomplete', 'expiring', 'incomplete', 'fresh'],
    ['rerun by hand', 'incomplete', 'expiring', 'incomplete', 'fresh'],
    ['scheduled rerun', 'ready', 'expiring', 'fresh', 'fresh'],
    ['overnight runs missed', 'incomplete', 'expired', 'missed', 'stale'],
    ['exception ended, library revoked', 'paused', 'expired', 'failed', 'failed'],
    ['corrected revision', 'ready', 'closed', 'fresh', 'fresh'],
    ['receipt edited afterwards', 'incomplete', 'closed', 'fresh', 'fresh'],
  ])
  expect(statusOf(rows)).toBe(0)
  for (const { receipts, suites, unreadable, step } of rows) {
    for (const { receipt } of suites) if (receipt !== null) expect(receipts).toContain(receipt)
    expect(unreadable).toHaveLength(step === 'receipt edited afterwards' ? 1 : 0)
  }
  const [merged, , , , , failed, corrected] = rows
  expect(corrected?.revision).not.toBe(merged?.revision)
  expect(corrected?.artifact).not.toBe(merged?.artifact)
  expect(corrected?.closedBy).toBe(corrected?.suites[0]?.receipt)
  // Nothing that failed is dropped from the history.
  expect(corrected?.receipts).toEqual(expect.arrayContaining([...failed?.receipts ?? []]))
  expect(JSON.stringify(rows)).not.toContain(DETAIL)
})
