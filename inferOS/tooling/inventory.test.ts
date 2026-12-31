import { describe, expect, it } from 'vitest'
import { compareInventories, parseInventory, parseTestLog, type Inventory, type TaskResult } from './inventory.ts'

const PASSED: TaskResult = { status: 'passed', passed: 10, failed: 0, skipped: 1, todo: 0, failures: [] }

function inventory(change: { task?: Partial<TaskResult>; stage?: 'passed' | 'failed' | 'not-run' } = {}): Inventory {
  return {
    revision: 'abc',
    tools: { node: 'v24.19.0', pnpm: '11.17.0' },
    stages: [{ name: 'lint', command: 'pnpm lint:check', status: change.stage ?? 'passed', seconds: 1 }],
    tests: { 'a#test': { ...PASSED, ...change.task } },
  }
}

/** The launcher's summary line for one finished command. */
const done = (task: string, end = '✓') => `  [3] ${task}: ~/packages/a$ gadgets-with-timeout --idle 60 -- vitest run ${end}`

describe('parseTestLog', () => {
  const A = [{ name: 'a#test', steps: 1 }]

  it('adds up every command inside one task', () => {
    const log = [
      '[a#test]  Test Files  9 passed (9)',
      '[a#test]       Tests  358 passed | 2 skipped (360)',
      '[b#build] unrelated',
      '[a#test]       Tests  4 passed | 1 todo (5)',
      done('a#test'),
      done('a#test'),
    ].join('\n')
    expect(parseTestLog(log, [{ name: 'a#test', steps: 2 }])).toEqual({
      'a#test': { status: 'passed', passed: 362, failed: 0, skipped: 2, todo: 1, failures: [] },
    })
    expect(parseTestLog(log, [{ name: 'a#test', steps: 3 }])['a#test']?.status).toBe('incomplete')
  })

  it('reads node --test output', () => {
    const log = `[a#test] ℹ pass 395\n[a#test] ℹ fail 1\n[a#test] ℹ skipped 2\n[a#test] ✖ kills the tree (12.5ms)\n[a#test] ✖ failing tests:\n${done('a#test', '✗ (exit code: 1)')}`
    expect(parseTestLog(log, A)['a#test']).toEqual({
      status: 'failed', passed: 395, failed: 1, skipped: 2, todo: 0, failures: ['kills the tree'],
    })
  })

  it('names failing tests once and strips colour codes', () => {
    const line = '[a#test] \u001b[31m FAIL \u001b[39m x.test.ts > adds'
    const log = `${line}\n${line}\n[a#test]       Tests  1 failed | 3 passed (4)\n${done('a#test', '✗ (exit code: 1)')}`
    expect(parseTestLog(log, A)['a#test']).toMatchObject({ status: 'failed', failed: 1, passed: 3, failures: ['x.test.ts > adds'] })
  })

  it('trusts the exit code over a clean test count', () => {
    const log = `[a#test]       Tests  9 passed (9)\n${done('a#test', '✗ (exit code: 124)')}`
    expect(parseTestLog(log, A)['a#test']?.status).toBe('failed')
  })

  it('does not count a task the launcher killed or never started', () => {
    const log = `[a#test]       Tests  9 passed (9)\n${done('a#test', '✗ (exit code: 137)')}`
    expect(parseTestLog(log, [...A, { name: 'b#test', steps: 1 }])).toMatchObject({
      'a#test': { status: 'incomplete', passed: 0 }, 'b#test': { status: 'incomplete' },
    })
  })
})

describe('parseInventory', () => {
  it('reads back what a run saved', () => {
    expect(parseInventory(JSON.stringify(inventory()))).toEqual(inventory())
  })

  it.each([
    ['no tests', { ...inventory(), tests: undefined }],
    ['an unknown status', { ...inventory(), tests: { 'a#test': { ...PASSED, status: 'fine' } } }],
    ['a negative count', { ...inventory(), tests: { 'a#test': { ...PASSED, passed: -1 } } }],
    ['a stage without a status', { ...inventory(), stages: [{ name: 'lint', command: 'x', seconds: 1 }] }],
  ])('refuses %s', (_, value) => {
    expect(() => parseInventory(JSON.stringify(value))).toThrow(/expected/)
  })
})

describe('compareInventories', () => {
  const regressions = (current: Inventory, before = inventory()) => compareInventories(before, current).regressions

  it('accepts the same results at a different speed', () => {
    const current = inventory()
    current.stages = current.stages.map((stage) => ({ ...stage, seconds: 99 }))
    expect(compareInventories(inventory(), current)).toEqual({ regressions: [], notes: [] })
  })

  it('accepts a known failure and reports a new one beside it', () => {
    const known = inventory({ task: { status: 'failed', failed: 1, failures: ['old'] } })
    expect(regressions(known, known)).toEqual([])
    const both = inventory({ task: { status: 'failed', failed: 2, failures: ['new', 'old'] } })
    expect(regressions(both, known)).toContain('a#test: new failure: new')
  })

  it.each([
    ['a stage that failed', inventory({ stage: 'failed' })],
    ['a stage that did not run', inventory({ stage: 'not-run' })],
    ['a stage that is missing', { ...inventory(), stages: [] }],
    ['a task that did not finish', inventory({ task: { status: 'incomplete' } })],
    ['a task that is missing', { ...inventory(), tests: {} }],
    ['a task that failed without naming a test', inventory({ task: { status: 'failed' } })],
    ['fewer passing tests', inventory({ task: { passed: 9 } })],
    ['a newly skipped test', inventory({ task: { skipped: 2 } })],
  ])('rejects %s', (_, current) => {
    expect(regressions(current)).not.toEqual([])
  })

  it('does not let a baseline that never ran a stage hide it', () => {
    expect(regressions(inventory({ stage: 'not-run' }), inventory({ stage: 'not-run' }))).not.toEqual([])
  })

  it('notes added passing tests without failing', () => {
    expect(compareInventories(inventory(), inventory({ task: { passed: 12 } }))).toEqual({
      regressions: [], notes: ['a#test: 2 more passed'],
    })
  })
})
