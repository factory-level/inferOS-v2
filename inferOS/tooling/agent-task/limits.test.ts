// Runs the real command, supervisor and Git against fake clients. No model is called.

import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createProject, runArgs, type Behaviour, type Project } from './fixtures/project.ts'

// Each test starts several processes, which is slow on a busy machine.
vi.setConfig({ testTimeout: 90_000 })

const clients = ['claude', 'codex'] as const
let project: Project

beforeEach(() => { project = createProject() })
afterEach(() => project.remove())

function run(behaviour: Behaviour, args: string[] = runArgs('claude')) {
  return project.start(args, { env: project.env({ behaviour }) }).result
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

it.each([['fix', 0, 1], ['wrong', 1, 3]] as const)('names a critical change without using an attempt: %s', async (behaviour, code, launches) => {
  const folder = join(project.directory, 'inferOS/domains/places')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'access.ts'), 'export {}\n')
  const result = await run(behaviour)
  expect(result.code).toBe(code)
  expect(result.output.match(/Decision needed before merge/g)).toHaveLength(1)
  expect(project.launches()).toHaveLength(launches)
})

it('uses 3 attempts by default', async () => {
  expect((await run('wrong')).output).toContain('Stopped (attempts) after 3 attempts')
  expect(project.launches()).toHaveLength(3)
})

it('starts no client when the check already passes', async () => {
  writeFileSync(join(project.directory, 'answer.txt'), 'right\n')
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

it('runs only in the worktree of a started task', async () => {
  const env = project.env({ behaviour: 'fix' })
  const inCheckout = await project.start(runArgs('claude'), { env, cwd: project.checkout }).result
  expect(inCheckout).toMatchObject({ code: 2, output: expect.stringContaining('Run this in the worktree') })
  const unknown = await run('fix', ['run', '--task', 'other', '--client', 'claude', '--prompt', 'x', '--', 'true'])
  expect(unknown).toMatchObject({ code: 2, output: expect.stringContaining('task.ts start other') })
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

it('saves the whole change and leaves the worktree as it was', async () => {
  await run('wrong', runArgs('claude', '--attempts', '1'))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: project.directory, encoding: 'utf8' })
  expect(git('status', '--porcelain')).toBe(' M answer.txt\n?? note-1.txt\n')
  git('apply', '--check', '--reverse', join(record(), 'last.patch'))
})

function record(): string {
  return join(project.checkout, '.git', 'inferos', 'agent-tasks', 'demo')
}
