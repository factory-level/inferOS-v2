import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { handoffs, type Report, reportSchema } from './handoff.ts'
import { SAMPLE, sampleFiles, titleFile } from './sample.ts'

const base = 'a'.repeat(40)
const stage = (change: Partial<Report['stages'][number]>): Report['stages'][number] => ({
  id: 'types', rule: 'inferOS-workflow-10-strict-types', status: 'failed', exitCode: 1, milliseconds: 5,
  findings: [`${SAMPLE}/title.ts:3 TS2322: Type 'string' is not assignable to type 'number'.`], ...change,
})
const report = (...stages: Report['stages']): Report =>
  reportSchema.parse({ set: 'fast', status: 'failed', base, milliseconds: 9, stages })

describe('handoff', () => {
  it('gives the rule, place, expectation, observation and one command', () => {
    expect(handoffs(report(stage({}), stage({ id: 'imports', status: 'passed', exitCode: 0, findings: [] })))).toEqual([{
      stage: 'types', rule: 'inferOS-workflow-10-strict-types', verdict: 'failed', exitCode: 1,
      location: `${SAMPLE}/title.ts:3`, expected: 'The inferOS project compiles without type errors.',
      observed: [`${SAMPLE}/title.ts:3 TS2322: Type 'string' is not assignable to type 'number'.`],
      countsAsAttempt: true, next: 'Fix the code, then check again.',
      reproduce: `node inferOS/tooling/verify/cli.ts stage types --base ${base}`,
    }])
  })

  it.each([[2], [1], [null]])('does not blame the code for a check without a verdict, exit %s', (exitCode) => {
    const [only] = handoffs(report(stage({ status: 'incomplete', exitCode })))
    expect(only).toMatchObject({ verdict: 'incomplete', countsAsAttempt: false, location: null })
    expect(only?.next).toContain('Do not change the code')
  })

  it.each(['/srv/work/title.ts:3 wrong', '~/title.ts:3 wrong', 'inferOS/../../title.ts:3 wrong', 'no place here'])(
    'gives no location for: %s', (finding) => {
      expect(handoffs(report(stage({ findings: [finding] })))[0]?.location).toBeNull()
    })

  it('knows what each stage of the real fast plan expects', () => {
    const cli = fileURLToPath(new URL('../../tooling/verify/cli.ts', import.meta.url))
    const fast = execFileSync(process.execPath, [cli, 'list'], { encoding: 'utf8' }).trim().split('\n')
      .map((line) => line.split(/\s+/)).filter(([, set]) => set === 'fast').map(([id = '']) => id)
    expect(fast).toContain('types')
    for (const { expected } of handoffs(report(...fast.map((id) => stage({ id }))))) {
      expect(expected).not.toBe('The check exits with 0.')
    }
  })
})

describe('sample edits', () => {
  it('change one file, or rename the field in all four', () => {
    expect(Object.keys(titleFile('Plan'))).toEqual([`${SAMPLE}/title.ts`])
    const [before, after] = [sampleFiles('Plan'), sampleFiles('Plan', 'heading')]
    expect(Object.keys(before).filter((path) => before[path] !== after[path])).toHaveLength(4)
  })
})
