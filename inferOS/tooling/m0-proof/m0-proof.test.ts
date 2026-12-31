import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { outermost } from './client-args.ts'
import { LAWS } from './matrix.ts'
import { readRecords, saveRecord, type RunRecord } from './records.ts'
import { formatResults } from './report.ts'
import { judge } from './run-case.ts'
import { conclude, evidence, wrapCommand } from './show.ts'

const run: Omit<RunRecord, 'at'> = {
  key: 'a', issue: 'FAC-1', client: 'none', commit: 'abc', command: 'node a.ts', expected: 'exit 1',
  observed: 'as expected', seconds: 1, attempts: 1, intervention: 'none', result: 'passed',
}
const required = [
  { key: 'a', issue: 'FAC-1', title: 'First', command: 'case a' },
  { key: 'b', issue: 'FAC-2', title: 'Second', command: 'case b' },
]

it('has a good and a bad case for each of the 12 laws, with unique ids', () => {
  expect(LAWS.map(({ number }) => number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
  for (const { cases } of LAWS) expect(new Set(cases.map(({ kind }) => kind))).toEqual(new Set(['good', 'bad']))
  const ids = LAWS.flatMap(({ cases }) => cases.map(({ id }) => id))
  expect(new Set(ids).size).toBe(ids.length)
})

it('accepts a failure only for the expected reason', () => {
  const expected = { exit: 1, shows: ['the rule'] }
  expect(judge(expected, { code: 1, output: 'broke the rule' }).result).toBe('passed')
  expect(judge(expected, { code: 1, output: 'something else' }).result).toBe('failed')
  expect(judge(expected, { code: 0, output: 'the rule' }).result).toBe('failed')
})

it('gives no verdict when the tool could not run', () => {
  const expected = { exit: 1, shows: [] }
  expect(judge(expected, { code: 2, output: '' }).result).toBe('unverified')
  expect(judge(expected, { code: null, output: '' }).result).toBe('unverified')
  expect(judge({ exit: 2, shows: [] }, { code: 2, output: '' }).result).toBe('passed')
})

it('reports a case without a run as unverified, and keeps M1 blocked', () => {
  const text = formatResults([{ ...run, at: '2026-01-01T00:00:00.000Z' }], required)
  expect(text).toContain('| FAC-1 | First | passed |')
  expect(text).toContain('| FAC-2 | Second | unverified |')
  expect(text).toContain('M1 stays blocked')
})

it('counts the newest run and still shows an earlier failure', () => {
  const text = formatResults([
    { ...run, at: '2026-01-01T00:00:00.000Z', result: 'failed', observed: 'exit 0' },
    { ...run, at: '2026-01-02T00:00:00.000Z' },
  ], required.slice(0, 1))
  expect(text).toContain('Every case passed.')
  expect(text).toContain('Earlier run, 2026-01-01T00:00:00.000Z: failed. exit 0')
})

it('keeps secrets and temporary paths out of the record', () => {
  const folder = mkdtempSync(join(tmpdir(), 'records-'))
  try {
    const path = join(folder, 'records.jsonl')
    const key = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('')
    saveRecord({ ...run, observed: `${key} in /tmp/m0-proof-Ab12/clone/a.ts` }, path)
    expect(readFileSync(path, 'utf8')).not.toContain(key)
    expect(readRecords(path)[0]?.observed).toBe('<redacted> in <scratch>/clone/a.ts')
  } finally {
    rmSync(folder, { recursive: true })
  }
})

it('shows real lines of output, cut to the width and marked', () => {
  const output = `pass  one\nFAIL  ${'x'.repeat(200)} [the-rule]\npass  two`
  const [line = '', ...more] = evidence(output, ['[the-rule]'])
  expect(more).toEqual([])
  expect(line).toContain('[the-rule]')
  expect(line).toContain('…')
  expect(line.length).toBeLessThanOrEqual(100)
  expect(evidence('a\nb\nc\nd', ['missing'])).toEqual(['    a', '    b', '    c', '    d'])
})

it('wraps every command to the width without changing it', () => {
  for (const { command } of LAWS.flatMap(({ cases }) => cases)) {
    const lines = wrapCommand(command)
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(100)
    expect(lines.join(' ').replaceAll('\\', '').split(/\s+/).slice(2)).toEqual(command)
  }
})

it('proves a law only when nothing is open, here or elsewhere', () => {
  const law = LAWS[0]
  if (law === undefined) throw new Error('there are no laws')
  const passed = { title: 'a', result: 'passed', observed: 'as expected' } as const
  expect(conclude(law, [passed], []).proven).toBe(true)
  const open = conclude(law, [passed], [{ title: 'live run', result: 'unverified', observed: 'not run yet' }])
  expect(open.proven).toBe(false)
  expect(open.lines.at(-2)).toContain('unverified: live run')
  expect(open.lines.at(-1)).toMatch(/^NOT PROVEN/)
})

it('hides a folder once, not also what is inside it', () => {
  expect(outermost(['/a', '/a/.git', '/ab', '/c/d'])).toEqual(['/a', '/ab', '/c/d'])
})
