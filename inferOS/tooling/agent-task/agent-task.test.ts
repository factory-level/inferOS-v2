// Runs the real command, supervisor and Git against fake clients. No model is called.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createProject, runArgs, waitFor, type Behaviour, type Project } from './fixtures/project.ts'
import { groupIsGone, isAlive } from './process.ts'

const clients = ['claude', 'codex'] as const
let project: Project

beforeEach(() => { project = createProject() })
afterEach(() => project.remove())

function run(behaviour: Behaviour, args: string[] = runArgs('claude'), cwd?: string) {
  return project.start(args, { env: project.env({ behaviour }), ...(cwd === undefined ? {} : { cwd }) }).result
}

describe.each(clients)('retry limits with %s', (client) => {
  it('stops a permanent failure at the attempt limit, and a rerun starts no client', async () => {
    const first = await run('wrong', runArgs(client, '--attempts', '2'))
    expect(first).toMatchObject({ code: 1, output: expect.stringContaining('Stopped (attempts) after 2 attempts') })
    expect(project.launches()).toHaveLength(2)

    const second = await run('wrong', runArgs(client))
    expect(second).toMatchObject({ code: 1, output: expect.stringContaining('already stopped (attempts)') })
    expect(project.launches()).toHaveLength(2)
  })

  it('recovers from a transient client failure within the budget', async () => {
    expect(await run('crash-once', runArgs(client))).toMatchObject({ code: 0, output: expect.stringContaining('Check passed after 2 attempts') })
    expect(project.launches()).toHaveLength(2)
  })

  it('writes a bounded handoff without any usage report', async () => {
    const env = project.env({ behaviour: 'wrong', usage: 'none' })
    const { code } = await project.start(runArgs(client, '--attempts', '2', '--max-tokens', '10'), { env }).result
    expect(code).toBe(1)
    const handoff = project.handoff('demo')
    expect(handoff).toContain('`attempts`')
    expect(handoff).toContain('Tokens: unknown, limit 10')
    expect(handoff).toContain('expected "right", got "wrong 2"')
    expect(handoff).toMatch(/answer\.txt[\s\S]*note-1\.txt/)
    expect(handoff).toContain('**Next decision:**')
    expect(handoff.length).toBeLessThan(20_000)
  })

  it('stops after an attempt that reaches the token limit', async () => {
    const { output } = await run('wrong', runArgs(client, '--max-tokens', '1000'))
    expect(output).toContain('Stopped (tokens) after 1 attempt')
    expect(project.launches()).toHaveLength(1)
  })
})

it('uses 3 attempts by default', async () => {
  expect((await run('wrong')).output).toContain('Stopped (attempts) after 3 attempts')
  expect(project.launches()).toHaveLength(3)
})

it('starts no client when the check already passes', async () => {
  writeFileSync(join(project.directory, 'answer.txt'), 'right\n')
  // The change has to be committed: a new task needs a clean worktree.
  execFileSync('git', ['-c', 'user.name=f', '-c', 'user.email=f@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qam', 'Right'], { cwd: project.directory })
  expect(await run('wrong')).toMatchObject({ code: 0 })
  expect(project.launches()).toHaveLength(0)
})

it('stops when the same failure comes back unchanged', async () => {
  expect(await run('same')).toMatchObject({ code: 1, output: expect.stringContaining('Stopped (same-failure) after 2 attempts') })
})

it('passes the rest of the cost limit to Claude Code and stops on it', async () => {
  const { output } = await run('wrong', runArgs('claude', '--max-usd', '0.5'))
  expect(output).toContain('Stopped (cost) after 2 attempts')
  expect(project.launches()[0]).toContain('"--max-budget-usd","0.5"')
  expect(project.launches()[1]).toContain('"--max-budget-usd","0.25"')
})

it('kills a client that hangs at the time limit, with everything it started', async () => {
  const { code, output } = await run('hang', runArgs('codex', '--minutes', '0.05'))
  expect({ code, output }).toMatchObject({ code: 1, output: expect.stringContaining('Stopped (time) after 1 attempt') })
  await expectNothingRunning()
  expect(project.handoff('demo')).toContain('answer.txt')
})

it('keeps the count when the runner is killed and the task restarts in another worktree', async () => {
  const args = runArgs('claude', '--attempts', '2')
  const { child, result } = project.start(args, { env: project.env({ behaviour: 'hang' }) })
  await waitFor(() => project.hanging().length === 1, 'the client')
  child.kill('SIGKILL')
  await result

  const again = await run('wrong', runArgs('claude'), project.addWorktree())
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

it('continues only after an explicit extension, which is recorded', async () => {
  await run('wrong', runArgs('claude', '--attempts', '1'))
  expect(await run('fix', ['extend', '--task', 'demo', '--attempts', '1'])).toMatchObject({ code: 2 })
  expect(await run('fix', ['extend', '--task', 'demo', '--attempts', '1', '--reason', 'clearer prompt'])).toMatchObject({ code: 0 })
  expect(await run('fix')).toMatchObject({ code: 0, output: expect.stringContaining('Attempt 2 of 2') })
  expect(readFileSync(join(record(), 'task.json'), 'utf8')).toContain('clearer prompt')
})

it('does not let new flags raise the limits of an existing task', async () => {
  await run('wrong', runArgs('claude', '--attempts', '1'))
  expect(await run('fix', runArgs('claude', '--attempts', '9'))).toMatchObject({ code: 2, output: expect.stringContaining('already has limits') })
  expect(project.launches()).toHaveLength(1)
})

it('refuses to guess the budget when the record is damaged', async () => {
  await run('wrong', runArgs('claude', '--attempts', '1'))
  writeFileSync(join(record(), 'task.json'), '{}')
  expect(await run('fix')).toMatchObject({ code: 2, output: expect.stringContaining('damaged') })
  expect(project.launches()).toHaveLength(1)
})

it('refuses a second run of a task that is already running', async () => {
  const { child, result } = project.start(runArgs('claude'), { env: project.env({ behaviour: 'hang' }) })
  await waitFor(() => project.hanging().length === 1, 'the client')
  expect(await run('fix')).toMatchObject({ code: 2, output: expect.stringContaining('already running') })
  child.kill('SIGINT')
  await result
})

it('refuses to start on uncommitted work', async () => {
  writeFileSync(join(project.directory, 'mine.txt'), 'my own work\n')
  expect(await run('fix')).toMatchObject({ code: 2, output: expect.stringContaining('Commit your own work') })
  expect(project.launches()).toHaveLength(0)
})

it('does not let a client start or extend a task', async () => {
  const env = { ...project.env({ behaviour: 'fix' }), INFEROS_AGENT_TASK: 'demo' }
  expect(await project.start(runArgs('claude'), { env }).result).toMatchObject({ code: 2, output: expect.stringContaining('Ask a person') })
})

it.each([
  { name: 'exits with 2', check: ['node', '-e', 'process.exit(2)'] },
  { name: 'does not exist', check: ['no-such-program'] },
])('hands off without a client when the check $name', async ({ check }) => {
  const args = ['run', '--task', 'demo', '--client', 'claude', '--prompt', 'x', '--', ...check]
  expect(await run('fix', args)).toMatchObject({ code: 1, output: expect.stringContaining('Stopped (check-unavailable)') })
  expect(project.launches()).toHaveLength(0)
})

it('leaves the index, files and object store alone when it saves the change', async () => {
  await run('wrong', runArgs('claude', '--attempts', '1'))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: project.directory, encoding: 'utf8' })
  expect(git('status', '--porcelain')).toBe(' M answer.txt\n?? note-1.txt\n')
  expect(git('count-objects')).toMatch(/^3 objects/)
  git('apply', '--check', '--reverse', join(record(), 'last.patch'))
})

function record(): string {
  return join(project.directory, '.git', 'inferos', 'agent-tasks', 'demo')
}

async function expectNothingRunning(): Promise<void> {
  const saved: unknown = JSON.parse(readFileSync(join(record(), 'task.json'), 'utf8'))
  for (const pid of project.hanging()) {
    await waitFor(() => !isAlive(pid), `client ${pid} to end`)
  }
  for (const [, pid] of JSON.stringify(saved).matchAll(/"supervisorPid":(\d+)/g)) {
    expect(await groupIsGone(Number(pid))).toBe(true)
  }
  expect(existsSync(join(record(), 'lock'))).toBe(false)
  expect(readdirSync(record()).filter((name) => name.endsWith('.tmp'))).toEqual([])
}
