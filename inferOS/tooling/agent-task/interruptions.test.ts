// What happens when a run is cut short: time limit, Ctrl-C, a killed runner. No model is called.

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createProject, runArgs, waitFor, type Behaviour, type Project } from './fixtures/project.ts'
import { groupIsGone, isAlive } from './process.ts'

// Each test starts several processes, which is slow on a busy machine.
vi.setConfig({ testTimeout: 90_000 })

let project: Project

beforeEach(() => { project = createProject() })
afterEach(() => project.remove())

function run(behaviour: Behaviour, args: string[] = runArgs('claude')) {
  return project.start(args, { env: project.env({ behaviour }) }).result
}

it('kills a client that hangs at the time limit, with everything it started', async () => {
  const { code, output } = await run('hang', runArgs('codex', '--minutes', '0.15'))
  expect({ code, output }).toMatchObject({ code: 1, output: expect.stringContaining('Stopped (time) after 1 attempt') })
  await expectNothingRunning()
  expect(project.handoff('demo')).toContain('answer.txt')
})

it('keeps the count when the runner is killed and its worktree is thrown away', async () => {
  const args = runArgs('claude', '--attempts', '2')
  const { child, result } = project.start(args, { env: project.env({ behaviour: 'hang' }) })
  await waitFor(() => project.hanging().length === 1, 'the client')
  child.kill('SIGKILL')
  await result

  await expectNothingRunning()
  project.discardAndRestart()
  const again = await run('wrong')
  expect(again.output).toContain('Attempt 2 of 2')
  expect(again.output).toContain('Stopped (attempts) after 2 attempts')
  expect(project.launches()).toHaveLength(2)
  expect(project.handoff('demo')).toContain('1. claude fake 1.0.0: interrupted')
  await expectNothingRunning()
})

it.each(['SIGINT', 'SIGTERM'] as const)('stops for good on %s and leaves nothing running', async (signal) => {
  const { child, result } = project.start(runArgs('codex'), { env: project.env({ behaviour: 'hang' }) })
  await waitFor(() => project.hanging().length === 1, 'the client')
  child.kill(signal)
  expect(await result).toMatchObject({ code: 1, output: expect.stringContaining('Stopped (cancelled)') })
  await expectNothingRunning()

  expect(await run('fix')).toMatchObject({ code: 1, output: expect.stringContaining('already stopped (cancelled)') })
  expect(project.launches()).toHaveLength(1)
})

it('refuses a second run of a task that is already running', async () => {
  const { child, result } = project.start(runArgs('claude'), { env: project.env({ behaviour: 'hang' }) })
  await waitFor(() => project.hanging().length === 1, 'the client')
  expect(await run('fix')).toMatchObject({ code: 2, output: expect.stringContaining('already running') })
  child.kill('SIGINT')
  await result
})

function record(): string {
  return join(project.checkout, '.git', 'inferos', 'agent-tasks', 'demo')
}

async function expectNothingRunning(): Promise<void> {
  const saved: unknown = JSON.parse(readFileSync(join(record(), 'task.json'), 'utf8'))
  for (const pid of project.hanging()) {
    await waitFor(() => !isAlive(pid), `client ${pid} to end`)
  }
  for (const [, pid] of JSON.stringify(saved).matchAll(/"supervisorPid":(\d+)/g)) {
    expect(await groupIsGone(Number(pid))).toBe(true)
  }
  expect(readdirSync(record()).filter((name) => name.endsWith('.tmp'))).toEqual([])
}
