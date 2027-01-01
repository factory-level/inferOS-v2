import { expect, it } from 'vitest'
import { formatJudgement } from './report.ts'
import type { Row } from './judge.ts'
import type { RunRecord } from './record.ts'

const run = (commit: string, evidence: RunRecord['evidence']): RunRecord => ({
  schema: 'performance-run/v1', evidence, reason: null, revision: { commit: commit.repeat(40), clean: commit === 'a' },
  owner: 'maintainer', trigger: 'test', command: 'run me', startedAt: '2026-12-31T00:00:00.000Z', elapsedMs: 12,
  workload: { name: 'example', version: 1, settings: {} }, machine: {}, conditions: { isolated: true, loadPerCpuBefore: 0, loadPerCpuAfter: 0 }, operations: [],
})
const row: Row = {
  operation: 'save', metric: 'queries', statistic: 'max', unit: '', limit: 4, allowedChange: { by: 'amount', value: 0 }, better: 'lower',
  gate: 'blocking', absoluteGate: 'blocking', baseline: 4, candidate: 5, difference: 1, status: 'over', reason: '',
}

it('names both revisions, every value, the owner and where to resume', () => {
  const text = formatJudgement({ verdict: 'failed', rows: [row], broken: ['save: stored twice'] }, run('b', 'measured'), run('a', 'measured'))
  expect(text).toContain('Baseline: aaaaaaaaaaaa')
  expect(text).toContain(`Candidate: ${'b'.repeat(40)} with uncommitted changes`)
  expect(text).toContain('| save | queries max | 4 | 5 | +1 | ≤ 4 blocking | +0 | OVER, blocks |')
  expect(text).toContain('BROKEN save: stored twice')
  expect(text).toContain('Owner: maintainer')
  expect(text).toContain('Decision: FAILED')
  expect(text).toMatch(/Resume: fix/)
})

it('never calls a simulated pass a measured one, and gives the reason of an inconclusive row', () => {
  expect(formatJudgement({ verdict: 'passed', rows: [row], broken: [] }, run('a', 'simulated'), undefined)).toContain('Decision: PASSED (simulated, says nothing about a real machine)')
  const open = formatJudgement({ verdict: 'inconclusive', rows: [{ ...row, candidate: null, baseline: null, difference: null, status: 'inconclusive', reason: 'no baseline' }], broken: [] }, run('a', 'measured'), undefined)
  expect(open).toContain('| save | queries max | – | – | – | ≤ 4 blocking | +0 | inconclusive: no baseline |')
  expect(open).toContain('Baseline: none')
  expect(open).toContain('Decision: INCONCLUSIVE, which is not a pass')
})
