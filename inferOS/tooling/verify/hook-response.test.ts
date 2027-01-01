import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { describe as describeReport, readInput, respond } from './hook-response.ts'
import { buildReport } from './report.ts'
import { stageEnvironment } from './process.ts'

const silent = { exitCode: 0, stdout: '', stderr: '' }

it('reads what both clients send', () => {
  expect(readInput('{"cwd":"/repo","session_id":"s","stop_hook_active":true}'))
    .toEqual({ cwd: '/repo', session: 's', continued: true })
  expect(readInput('{"cwd":"/repo"}')).toMatchObject({ cwd: '/repo', continued: false })
  expect(() => readInput('')).toThrow()
})

it('shows the agent only what did not pass', () => {
  const stage = { rule: 'r', exitCode: 0, milliseconds: 0, notes: [], omittedFindings: 0 }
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

// A checkout without any check scripts, so every stage reports that it is missing.
describe('in a checkout whose checks cannot run', () => {
  let root = ''
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'inferos-hook-'))
    vi.stubEnv('TMPDIR', join(root, '.git'))
    vi.stubEnv('INFEROS_AGENT_TASK', undefined)
    const git = (...args: string[]) => execFileSync(
      'git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { env: stageEnvironment() })
    git('init', '--quiet')
    git('commit', '--quiet', '--allow-empty', '-m', 'base')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  })
  const input = (continued = false) => JSON.stringify({ cwd: root, session_id: 's', stop_hook_active: continued })
  const edit = () => {
    mkdirSync(join(root, 'inferOS'))
    writeFileSync(join(root, 'inferOS/a.ts'), 'export {}\n')
  }

  it('says nothing when nothing changed', async () => {
    expect(await respond('edit', input())).toEqual(silent)
    expect(await respond('stop', input())).toEqual(silent)
  })

  it('tells the agent after an edit, whatever tool made it', async () => {
    edit()
    expect(await respond('edit', input())).toMatchObject({ exitCode: 2, stderr: expect.stringContaining('NOT RUN') })
  })

  it('refuses to end the turn, then stops and tells the person', async () => {
    edit()
    expect(await respond('stop', input())).toMatchObject({ exitCode: 2 })
    const last = await respond('stop', input(true))
    expect(last).toMatchObject({ exitCode: 0, stderr: '' })
    expect(last.stdout).toContain('Stopped without a pass (a check could not run)')
  })

  it('adds the review that a critical change needs, once', async () => {
    mkdirSync(join(root, 'inferOS/domains/places'), { recursive: true })
    writeFileSync(join(root, 'inferOS/domains/places/access.ts'), 'export {}\n')
    expect(await respond('edit', input())).toMatchObject({ exitCode: 2, stdout: '' })
    await respond('stop', input())
    expect((await respond('stop', input(true))).stdout).toContain('Decision needed before merge')
    await respond('stop', input())
    expect((await respond('stop', input(true))).stdout).not.toContain('Decision needed')
  })

  it('adds it after a pass too, here for a critical file that was deleted', async () => {
    const path = join(root, 'inferOS/domains/places/access.ts')
    mkdirSync(join(root, 'inferOS/domains/places'), { recursive: true })
    writeFileSync(path, 'export {}\n')
    const git = (...args: string[]) => execFileSync(
      'git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { env: stageEnvironment() })
    git('add', '--all')
    git('commit', '--quiet', '-m', 'access')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    rmSync(path)
    expect((await respond('stop', input())).stdout).toContain('Decision needed before merge')
    expect(await respond('stop', input())).toEqual(silent)
  })

  it('leaves a client that law 12 started to its runner', async () => {
    edit()
    vi.stubEnv('INFEROS_AGENT_TASK', 'some-task')
    expect(await respond('stop', input())).toEqual(silent)
    expect(await respond('edit', input())).toMatchObject({ exitCode: 2 })
  })
})
