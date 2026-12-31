import { describe, expect, it } from 'vitest'
import { exitCodeFor, format, readReport } from './report.ts'

const source = 'const ok = size <= 100\nconst name = path.join(".")\n'

const mutant = (status: string, extra: object = {}) => ({
  id: '1',
  mutatorName: 'EqualityOperator',
  replacement: 'size < 100',
  status,
  location: { start: { line: 1, column: 12 }, end: { line: 1, column: 23 } },
  ...extra,
})

const report = (...mutants: object[]) => JSON.stringify({ files: { 'a.ts': { source, mutants } } })
const read = (...mutants: object[]) => readReport(report(...mutants), ['a.ts'])

describe('exit code', () => {
  it.each([
    ['every mutant is detected', [mutant('Killed'), mutant('Timeout')], 0],
    ['the rest are equivalent', [mutant('Killed'), mutant('Ignored', { statusReason: 'equivalent: why' })], 0],
    ['one survives', [mutant('Killed'), mutant('Survived')], 1],
    ['one has no coverage', [mutant('Killed'), mutant('NoCoverage')], 1],
    ['one is ignored without a reason', [mutant('Killed'), mutant('Ignored', { statusReason: 'Ignored using a comment' })], 1],
    ['the reason is empty', [mutant('Killed'), mutant('Ignored', { statusReason: 'equivalent: ' })], 1],
    ['one has no verdict', [mutant('Killed'), mutant('RuntimeError')], 2],
    ['all are equivalent, so nothing was tested', [mutant('Ignored', { statusReason: 'equivalent: why' })], 2],
    ['one survives and one has no verdict', [mutant('Survived'), mutant('RuntimeError')], 1],
  ])('when %s', (_name, mutants, expected) => {
    expect(exitCodeFor(read(...mutants))).toBe(expected)
  })
})

it('keeps survivors and equivalent changes apart, with the place and the reason', () => {
  const text = format(read(
    mutant('Survived'),
    mutant('Ignored', {
      statusReason: 'equivalent: the path has one part.',
      mutatorName: 'StringLiteral',
      replacement: '""',
      location: { start: { line: 2, column: 24 }, end: { line: 2, column: 27 } },
    }),
    mutant('Killed'),
  ))
  expect(text).toBe([
    'Survived: tests ran this code but did not notice the change: 1',
    '  a.ts:1 EqualityOperator: size <= 100 → size < 100',
    'Survived: no test runs this code: 0',
    'Left out without an "equivalent:" reason: 0',
    'No verdict: Stryker could not test the change: 0',
    'Equivalent: reviewed, a caller cannot see the change: 1',
    '  a.ts:2 StringLiteral: "." → ""',
    '    the path has one part.',
    'Detected: 1',
  ].join('\n'))
})

it('refuses a report without mutants for a file in scope', () => {
  expect(() => readReport(report(), ['a.ts'])).toThrow('no mutants for a.ts')
  expect(() => readReport(report(mutant('Killed')), ['a.ts', 'b.ts'])).toThrow('no mutants for b.ts')
})

it('refuses a report it does not understand', () => {
  expect(() => readReport('{}', [])).toThrow()
  expect(() => read(mutant('Excused'))).toThrow()
})
