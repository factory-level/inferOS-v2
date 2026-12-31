import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { overallStatus, runPipeline } from './pipeline.ts'
import type { ReadyStage, Stage } from './stages.ts'

let root = ''
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'inferos-pipeline-')) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** A stage whose check is `source`. */
function fake(id: string, source: string, timeoutSeconds = 20): ReadyStage {
  writeFileSync(join(root, `${id}.mjs`), source)
  return { id, law: '11-one-pipeline', set: 'fast', timeoutSeconds, command: () => [`${id}.mjs`] }
}

const run = (stages: Stage[], signal?: AbortSignal) =>
  runPipeline(stages, { root, context: { set: 'full', base: 'HEAD' }, concurrency: 2, signal })

describe('one stage', () => {
  it.each([
    ['passes on exit 0', 'process.exitCode = 0', 'passed', 0],
    ['fails on exit 1', "console.error('libs/a.ts:3 rule: wrong'); process.exitCode = 1", 'failed', 1],
    ['has no verdict on exit 2', "console.error('could not run: no model'); process.exitCode = 2", 'incomplete', 2],
    ['has no verdict on an unknown exit code', 'process.exitCode = 7', 'incomplete', 7],
    ['has no verdict when it crashes', "throw new Error('planted')", 'incomplete', 1],
    ['has no verdict when it cannot load', "import './gone.mjs'", 'incomplete', 1],
    ['has no verdict when it is killed', "process.kill(process.pid, 'SIGKILL')", 'incomplete', null],
  ])('%s', async (_name, source, status, exitCode) => {
    expect(await run([fake('stage', source)])).toMatchObject([{ id: 'stage', status, exitCode }])
  })

  it('names the place and keeps the rest of the output out', async () => {
    const [result] = await run([fake('stage', `
      console.log('const password = 1')
      console.error('libs/a.ts:3 rule: wrong')
      process.exitCode = 1`)])
    expect(result?.findings).toEqual(['libs/a.ts:3 rule: wrong'])
  })

  it('keeps notes from a stage that passed', async () => {
    const [result] = await run([fake('stage', "console.log('note: known problem'); console.log('chatter')")])
    expect(result).toMatchObject({ status: 'passed', findings: [], notes: ['note: known problem'] })
  })

  it('has no verdict when its script is missing', async () => {
    const stage: Stage = { ...fake('stage', ''), command: () => ['gone.mjs'] }
    expect(await run([stage])).toMatchObject([{ status: 'incomplete', findings: ['gone.mjs is missing'] }])
  })

  it('has no verdict while its check does not exist', async () => {
    const stage: Stage = { id: 'later', law: '06-regenerate', set: 'full', waitingFor: 'FAC-500' }
    expect(await run([stage])).toMatchObject([
      { status: 'incomplete', findings: ['this check does not exist yet (FAC-500)'] },
    ])
  })

  it('has no verdict when it takes too long, even if a process it started lives on', async () => {
    const stage = fake('slow', `
      import { spawn } from 'node:child_process'
      spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' })
      setInterval(() => {}, 1000)`, 1)
    expect(await run([stage])).toMatchObject([{ status: 'incomplete', findings: ['stopped after 1 seconds'] }])
  })

  it('has no verdict when the run is cancelled', async () => {
    const stop = new AbortController()
    const forever = 'setInterval(() => {}, 1000)'
    // Two run at a time, so the third is still waiting when the run is cancelled.
    const running = run([fake('one', forever), fake('two', forever), fake('waiting', '')], stop.signal)
    await sleep(300)
    stop.abort()
    expect((await running).map(({ status }) => status)).toEqual(['incomplete', 'incomplete', 'incomplete'])
  })
})

describe('the whole run', () => {
  it('runs every stage after a failure and keeps the order', async () => {
    const results = await run([
      fake('first', 'setTimeout(() => {}, 200)'), fake('second', 'process.exitCode = 1'), fake('third', ''),
    ])
    expect(results.map(({ id, status }) => [id, status])).toEqual([
      ['first', 'passed'], ['second', 'failed'], ['third', 'passed'],
    ])
  })

  const result = (status: 'passed' | 'failed' | 'incomplete') => (
    { id: 'x', rule: 'x', status, exitCode: 0, milliseconds: 0, findings: [], notes: [], omittedFindings: 0 })

  it('passes only if every stage passed', () => {
    expect(overallStatus([result('passed'), result('passed')])).toBe('passed')
    expect(overallStatus([result('passed'), result('incomplete')])).toBe('incomplete')
    expect(overallStatus([result('incomplete'), result('failed')])).toBe('failed')
    expect(overallStatus([])).toBe('incomplete')
  })
})
