import { expect, it } from 'vitest'
import type { StageResult } from './pipeline.ts'
import { buildReport, formatMarkdown, formatStage, formatVerdict } from './report.ts'

const stage = (id: string, status: StageResult['status'], findings: string[] = []): StageResult => (
  { id, rule: 'inferOS-workflow-11-one-pipeline', status, exitCode: 0, milliseconds: 1500, findings, notes: [], omittedFindings: 0 })
const report = (stages: StageResult[]) =>
  buildReport({ set: 'full', commit: 'c0', base: 'b0', uncommittedChanges: false, milliseconds: 2000, stages })

it('never calls a run with a missing verdict a pass', () => {
  const text = formatVerdict(report([stage('types', 'passed'), stage('secrets', 'incomplete')]))
  expect(text).toBe('inferOS checks: NOT RUN. 1 passed, 0 failed, 1 did not run, in 2.0 s.')
})

it('gives the command that reproduces the run', () => {
  const markdown = formatMarkdown(report([stage('types', 'passed')]))
  expect(markdown).toContain('node inferOS/tooling/verify/cli.ts full --base b0')
  expect(markdown).toContain('| types | pass | 1.5 s | inferOS-workflow-11-one-pipeline |')
})

it('shows a note although the stage passed', () => {
  const noted = { ...stage('dependencies', 'passed'), notes: ['note: known problem'] }
  expect(formatMarkdown(report([noted]))).toContain('- `note: known problem`')
  expect(formatStage(noted)).toContain('note: known problem')
})

it('keeps a finding from breaking out of its quote', () => {
  const markdown = formatMarkdown(report([stage('types', 'failed', ['a.ts:1 `x`\n# Heading'])]))
  expect(markdown).toContain("- `a.ts:1 'x' # Heading`\n")
})
