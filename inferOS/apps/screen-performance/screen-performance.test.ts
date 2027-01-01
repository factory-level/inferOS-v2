import { expect, it } from 'vitest'
import { formatJudgement, judge, runRecord, type OperationRecord, type RunRecord } from '../../libs/performance-budget/index.ts'
import { measureBrowser, run, SETTINGS } from './browser.ts'
import { browserBudget, bundleBudget } from './budgets.ts'
import { buildPage, measureBundle, weighPage } from './bundle.ts'

const over = (record: RunRecord, baseline: RunRecord) => judge({
  budget: record.workload.name === 'screen-bundle' ? bundleBudget : browserBudget, candidate: record, baseline, scope: 'all',
}).rows.filter(({ status }) => status === 'over').map(({ operation, metric }) => `${operation} ${metric}`)
const given = { trigger: 'test', command: 'test' }

it('gives the same sizes for the same page, and names the module behind unexpected growth', { timeout: 30_000 }, async () => {
  const baseline = await measureBundle(given)
  const again = await measureBundle(given)
  expect(again.operations).toEqual(baseline.operations)
  expect(over(again, baseline)).toEqual([])
  const oversized = runRecord.parse(await measureBundle({ ...given, fault: 'oversized' }))
  expect(over(oversized, baseline)).toEqual(['initial jsBytes', 'initial jsGzipBytes'])
  const report = formatJudgement(judge({ budget: bundleBudget, candidate: oversized, baseline, scope: 'all' }), oversized, baseline)
  expect(report).toMatch(/\| planted\/unused-padding\.js \| 0 \| 24\d{3} \|/)
  expect(report.match(/^\| draft-screen\/client\.ts \|/gm)).toBeNull()
  // A slow page is not a large one: each fault has to trip its own budget.
  for (const fault of ['delayed', 'unreachable-save'] as const) {
    expect(over(await measureBundle({ ...given, fault }), baseline)).toEqual([])
  }
})

it('counts linked and inline files as initial and other scripts as lazy', () => {
  const html = '<style>a{}</style><link rel="stylesheet" href="/a.css"><script type="module" src="/a.js"></script>'
  const files = new Map([['a.js', '12345'], ['a.css', 'b{}'], ['later.js', '123'], ['worker.mjs', '1234']])
  const [initial, lazy] = weighPage({ html, files })
  expect(initial?.metrics).toMatchObject({ jsBytes: [[5]], cssBytes: [[6]], files: [[3]] })
  expect(lazy?.metrics).toMatchObject({ jsBytes: [[7]], files: [[2]] })
  expect(() => weighPage({ html, files: new Map() })).toThrow('a.css, which was not built')
  expect(() => weighPage({ html: '', files })).toThrow('loads nothing')
})

it('keeps the marks the page server needs', { timeout: 30_000 }, async () => {
  const { html } = await buildPage()
  expect(html).toContain('<!-- fields -->')
  expect(html).toContain('<body>')
})

it('never passes without a browser', async () => {
  const lines: string[] = []
  expect(await run(undefined, [], (line) => lines.push(line))).toBe(2)
  expect(lines.join('\n')).toContain('candidate unavailable: no browser was connected')
  expect(await run(undefined, ['--fault', 'unknown'], () => {})).toBe(2)
})

/** A finished browser run on a made-up clock. Nothing here was measured. */
async function simulated(usableMs: number, broken: string[] = []): Promise<RunRecord> {
  const values = (value: number) => Array.from({ length: SETTINGS.repetitions }, () => Array.from({ length: SETTINGS.samples }, () => value))
  const load = (operation: string): OperationRecord => ({
    operation, attempts: 20, broken: [], metrics: {
      requests: values(3), firstPaintMs: values(50), usableMs: values(usableMs), layoutShift: values(0), longTaskMs: values(0),
    },
  })
  const save = { operation: 'save', attempts: 20, broken, metrics: { saveRequests: values(1), confirmMs: values(20) } }
  const unavailable = await measureBrowser(undefined, { command: 'test' })
  return { ...unavailable, evidence: 'simulated', reason: null, machine: { simulated: true }, operations: [load('first-load'), save, load('reload')] }
}

it('flags a slow render separately, passes the corrected one and never lets speed hide a broken journey', async () => {
  const baseline = await simulated(100)
  expect(over(await simulated(1_600), baseline)).toEqual(['first-load usableMs', 'reload usableMs'])
  expect(over(await simulated(100), baseline)).toEqual([])
  expect(judge({ budget: browserBudget, candidate: await simulated(1, ['lost']), baseline, scope: 'all' }).verdict).toBe('failed')
})

it('gives no timing verdict for another browser or a shared machine', async () => {
  const baseline = await simulated(100)
  const reasons = (candidate: RunRecord, against: RunRecord) =>
    new Set(judge({ budget: browserBudget, candidate, baseline: against, scope: 'all' }).rows.map(({ reason }) => reason))
  const other = { ...baseline, workload: { ...baseline.workload, settings: { ...SETTINGS, browser: 'chromium 1' } } }
  expect(reasons(other, baseline)).toEqual(new Set(['another workload: browser']))
  const real: RunRecord = { ...baseline, evidence: 'measured', machine: {}, conditions: { isolated: false, loadPerCpuBefore: 0, loadPerCpuAfter: 0 } }
  expect(reasons(real, real)).toEqual(new Set(['', 'candidate machine was not isolated']))
})
