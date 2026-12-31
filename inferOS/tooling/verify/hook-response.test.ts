import { describe, expect, it } from 'vitest'
import { decide, describe as describeReport, readInput } from './hook-response.ts'
import { buildReport } from './report.ts'

const verdict = (status: 'passed' | 'failed' | 'incomplete') => ({ fingerprint: 'x', status, message: 'libs/a.ts:1' })
const silent = { exitCode: 0, stdout: '', stderr: '' }

describe('decide', () => {
  it('says nothing about a pass', () => {
    expect(decide('edit', verdict('passed'), false)).toEqual(silent)
    expect(decide('stop', verdict('passed'), false)).toEqual(silent)
  })

  it.each(['failed', 'incomplete'] as const)('sends a %s verdict to the agent', (status) => {
    expect(decide('edit', verdict(status), true)).toEqual({ exitCode: 2, stdout: '', stderr: 'libs/a.ts:1' })
    expect(decide('stop', verdict(status), false)).toEqual({ exitCode: 2, stdout: '', stderr: 'libs/a.ts:1' })
  })

  it('refuses the end of a turn only once, then tells the person', () => {
    const response = decide('stop', verdict('failed'), true)
    expect(response).toMatchObject({ exitCode: 0, stderr: '' })
    expect(JSON.parse(response.stdout)).toEqual({ systemMessage: 'Stopped without a pass.\nlibs/a.ts:1' })
  })
})

it('reads what both clients send', () => {
  expect(readInput('{"cwd":"/repo","stop_hook_active":true}')).toEqual({ cwd: '/repo', alreadyContinued: true })
  expect(readInput('{"cwd":"/repo"}')).toEqual({ cwd: '/repo', alreadyContinued: false })
  expect(() => readInput('')).toThrow()
})

it('shows the agent only what did not pass', () => {
  const stage = { rule: 'r', exitCode: 0, milliseconds: 0, omittedFindings: 0 }
  const text = describeReport(buildReport({
    set: 'fast', commit: 'c', base: 'b', uncommittedChanges: true, milliseconds: 0,
    stages: [
      { ...stage, id: 'good', status: 'passed', findings: [] },
      { ...stage, id: 'bad', status: 'failed', findings: ['libs/a.ts:1 rule'] },
    ],
  }))
  expect(text).toContain('libs/a.ts:1 rule')
  expect(text).not.toContain('good')
})
