import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createFixture, KEY } from './fixture.ts'
import { startInstance } from './instance.ts'
import { identifyProcess, processState, stopProcess } from './processes.ts'
import { runTrial } from './run-trial.ts'
import { attemptEnvironment, attemptPaths, type Trials } from './trials.ts'

// Starting a process takes seconds on a busy machine. The checks themselves do not depend on speed.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 30_000 })

let fixture: ReturnType<typeof createFixture>
let trials: Trials
beforeEach(() => {
  fixture = createFixture()
  trials = fixture.open({ limits: { maxConcurrent: 2, maxQueued: 4 } })
})
afterEach(async () => {
  const { runningProcesses } = trials.status()
  await trials.dispose() // A failed test leaves its process running.
  fixture.remove()
  expect(runningProcesses).toBe(0)
})

it('restarts one instance with its data, its revoked grant and its neighbour intact', async () => {
  const [a, b] = await Promise.all([trials.start(fixture.createRun(trials)), trials.start(fixture.createRun(trials, 'two'))])
  const [one, two] = await Promise.all([startInstance(trials, a), startInstance(trials, b)])
  await Promise.all([
    one.perform({ do: 'write', key: KEY, value: 'from a' }), two.perform({ do: 'write', key: KEY, value: 'from b' }),
  ])
  await one.perform({ do: 'revoke', grant: 'calendar' })
  await trials.stopProcesses(a.claim)
  const again = await startInstance(trials, a)
  expect(again.pid).not.toBe(one.pid)
  expect(await again.perform({ do: 'call', service: 'calendar', operation: 'book' })).toMatchObject({
    answer: null, state: { writes: 1, records: { [KEY]: 'from a' }, calls: [{ service: 'calendar', allowed: false }] },
  })
  const visible = await two.perform({ do: 'call', service: 'calendar', operation: 'book' })
  expect(visible).toMatchObject({ answer: 'fake calendar accepted', state: { writes: 1, records: { [KEY]: 'from b' } } })
  const persisted = trials.open(b.claim)
  expect(persisted.state()).toEqual(visible.state)
  persisted.close()
  await Promise.all([trials.finish(a.claim, 'passed'), trials.finish(b.claim, 'passed')])
})

it('tells a wrong result, a crash, a timeout, a full heap and a cancellation apart', async () => {
  const run = fixture.createRun(trials)
  const results = await Promise.all([
    runTrial(trials, run, [{ do: 'write', key: KEY, value: 'x' }, { do: 'expect', key: KEY, value: 'x' }]),
    runTrial(trials, run, [{ do: 'expect', key: KEY, value: 'x' }]),
    runTrial(trials, run, [{ do: 'exit' }]),
    runTrial(trials, run, [{ do: 'hang' }], { timeoutMs: 1_000 }),
    runTrial(trials, run, [{ do: 'fill-memory' }], { heapMiB: 32, timeoutMs: 30_000 }),
  ])
  expect(results.map(({ evidence }) => evidence.outcome)).toEqual(['passed', 'product_defect', 'crashed', 'timed_out', 'resource_failure'])
  const late = new AbortController()
  const hanging = runTrial(trials, run, [{ do: 'hang' }], { signal: late.signal })
  await vi.waitFor(() => expect(trials.status().runningProcesses).toBe(1), { timeout: 20_000 })
  late.abort()
  expect((await hanging).evidence.outcome).toBe('cancelled')
  expect(trials.status()).toMatchObject({ occupied: 0, folders: 0 })
})

it('ends a hung trial when the run is out of time', async () => {
  const run = fixture.createRun(trials, 'one', { maxAttempts: 1, maxMs: 1_500 })
  expect((await runTrial(trials, run, [{ do: 'hang' }])).evidence.outcome).toBe('budget_exhausted')
})

it('gives an instance nothing from this process, and refuses it a stale claim', async () => {
  vi.stubEnv('SYNTHETIC_PERSONAL_SETTING', 'must not arrive')
  const a = await trials.start(fixture.createRun(trials))
  const instance = await startInstance(trials, a)
  const environment = readFileSync(`/proc/${instance.pid}/environ`, 'utf8').split('\0').map((entry) => entry.split('=')[0])
  vi.unstubAllEnvs()
  expect(environment.filter((name) => name && !name.startsWith('NODE_CHANNEL')).toSorted()).toEqual(Object.keys(attemptEnvironment(a.folder)).toSorted())
  const next = await trials.reset(a.claim)
  expect(processState(identifyProcess(process.pid))).toBe('running')
  await expect(startInstance(trials, a)).rejects.toThrow('stale_session')
  expect(readFileSync(join(attemptPaths(a.folder).source, 'app.js'), 'utf8')).toContain("'one'")
  await trials.finish(next, 'passed')
})

it('never signals a process whose number was reused or cannot be checked', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  if (child.pid === undefined) throw new Error('no process')
  const real = identifyProcess(child.pid)
  expect(await stopProcess({ ...real, start: '1' })).toBe(true)
  expect(await stopProcess({ ...real, boot: 'an earlier boot' })).toBe(true)
  expect(await stopProcess({ ...real, init: 'another sandbox' })).toBe(false)
  expect(processState(real)).toBe('running')
  const ended = once(child, 'exit')
  expect(await stopProcess(real)).toBe(true)
  await ended
})
