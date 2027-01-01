// Real Git worktrees, task tool, launcher, command and processes. Only the Workshop server and `pnpm` are
// stand-ins, so this shows who owns what and what cleanup removes, but nothing about a real build.
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFixture, type Behaviour } from '../workshop-launch/fixture/repository.ts'
import { PORT_RANGE } from '../workshop-launch/ports.ts'
import { isRunning, ownedProcesses } from '../workshop-launch/processes.ts'
import { openRegistry, type Registry } from '../workshop-launch/registry.ts'
import { openWorkshopTrials, type AttemptRecord } from './trials.ts'

const CLI = join(import.meta.dirname, 'cli.ts')
const SCRATCH = `.tanstack/tmp/0123abcd-${'0123456789abcdef'.repeat(2)}`

describe.skipIf(process.platform !== 'linux')('the life of an attempt, with real Git and processes', { timeout: 60_000 }, () => {
  let fixture: ReturnType<typeof createFixture>
  let main: string
  let registry: Registry
  let trials: Awaited<ReturnType<typeof openWorkshopTrials>>

  const git = (...args: string[]) => execFileSync('git', args, { cwd: main, encoding: 'utf8' }).trim()
  const begin = (behaviour: Behaviour) => {
    fixture.setBehaviour(main, behaviour)
    return trials.start({ owner: 'synthetic' })
  }
  const last = (): AttemptRecord => {
    const record = trials.list().at(-1)
    if (!record) throw new Error('no attempt')
    return record
  }
  /** What an attempt has on this computer. All of it goes when it ends. */
  const leftovers = ({ task, worktree, privateFolder, runId }: AttemptRecord) => ({
    worktree: worktree !== null && existsSync(worktree), privateFolder: existsSync(privateFolder),
    run: registry.list().some((run) => run.runId === runId), refs: git('for-each-ref', '--format=%(refname)', `refs/heads/${task}`, `refs/inferos/base/${task}`),
  })
  const NOTHING = { worktree: false, privateFolder: false, run: false, refs: '' }

  beforeEach(async () => {
    fixture = createFixture()
    main = join(fixture.folder, 'main')
    const bin = join(fixture.folder, 'bin')
    for (const folder of [bin, join(fixture.folder, 'tmp')]) mkdirSync(folder)
    writeFileSync(join(bin, 'pnpm'), '#!/bin/sh\nmkdir -p node_modules\n')
    chmodSync(join(bin, 'pnpm'), 0o755)
    vi.stubEnv('PATH', `${bin}:${process.env['PATH']}`)
    vi.stubEnv('TMPDIR', join(fixture.folder, 'tmp'))
    vi.stubEnv('CLOUDFLARE_API_TOKEN', 'synthetic-token')
    registry = openRegistry(join(fixture.folder, 'state'))
    // The launcher's own tests run at the same time with another book of ports, and start from the lowest.
    using db = new DatabaseSync(join(registry.folder, 'runs.sqlite'))
    for (let port: number = PORT_RANGE.first; port < PORT_RANGE.first + 100; port++) db.prepare('INSERT INTO ports VALUES (?, ?)').run(port, 'launcher-tests')
    trials = await openWorkshopTrials({ repository: main, registry })
  })
  afterEach(async () => {
    for (const { attemptId, status } of trials.list()) if (status !== 'closed') await trials.stop(attemptId).catch(() => undefined)
    trials[Symbol.dispose]()
    registry[Symbol.dispose]()
    vi.unstubAllEnvs()
    await fixture.dispose()
  })

  it('runs two attempts at one revision beside a third at another, and stopping one leaves the others alone', async () => {
    const older = git('rev-parse', 'HEAD')
    fixture.setBehaviour(main, 'works')
    const [a, b, c] = await Promise.all([
      trials.start({ owner: 'synthetic' }), trials.start({ owner: 'synthetic' }),
      trials.start({ owner: 'synthetic', commit: git('rev-parse', 'HEAD') }),
    ])
    expect(a.commit).not.toBe(older)
    for (const [value, { worktree }] of [['a', a], ['b', b], ['c', c]] as const) writeFileSync(join(worktree, 'node_modules/marker'), value)
    // What the server itself was given, through the command and the launcher.
    const environments = await Promise.all([a, b, c].map(async ({ url }): Promise<unknown> => (await fetch(`${url}/environment`)).json()))
    for (const [index, attempt] of [a, b, c].entries()) {
      const { HOME, TMPDIR, pnpm_config_cache_dir } = attempt.env
      expect(environments[index]).toMatchObject({ HOME, TMPDIR, pnpm_config_cache_dir, PUBLIC_BASE_URL: attempt.url })
      expect(environments[index]).not.toHaveProperty('CLOUDFLARE_API_TOKEN')
    }
    const { servers = [] } = registry.list().find(({ runId }) => runId === a.runId) ?? {}
    await trials.stop(a.attemptId)
    expect(ownedProcesses(servers, a.worktree)).toEqual([])
    expect(await fetch(a.url).catch(() => 'closed')).toBe('closed')
    for (const [value, attempt] of [['b', b], ['c', c]] as const) {
      expect(readFileSync(join(attempt.worktree, 'node_modules/marker'), 'utf8')).toBe(value)
      expect(await trials.use(attempt.attemptId)).toEqual(attempt)
    }
  })

  it('removes the scratch files that the build left in its own worktree', async () => {
    const { attemptId, worktree } = await begin('leaves-scratch')
    expect(existsSync(join(worktree, SCRATCH))).toBe(true)
    expect(await trials.stop(attemptId)).toMatchObject({ status: 'closed', outcome: 'stopped', keptBranch: null })
    expect(leftovers(last())).toEqual(NOTHING)
  })

  it('removes them too when the build fails after leaving them', async () => {
    await expect(begin('leaves-scratch-then-fails')).rejects.toMatchObject({ code: 'setup_failed' })
    const { runId, logs } = last()
    expect(last()).toMatchObject({ status: 'closed', outcome: 'setup_failed', keptBranch: null, logs: [{ name: 'server.log' }] })
    // The launcher keeps the logs of a failed start, and the attempt says which they are.
    expect(readFileSync(join(registry.runFolder(runId ?? ''), 'server.log'))).toHaveLength(logs[0]?.bytes ?? -1)
    expect(leftovers(last())).toEqual(NOTHING)
  })

  it('keeps edits, new files and commits on the branch, whether or not there are scratch files', async () => {
    const { attemptId, worktree } = await begin('leaves-scratch')
    writeFileSync(join(worktree, 'name.txt'), 'committed\n')
    fixture.commitFiles(worktree, { 'committed.txt': 'committed\n' })
    writeFileSync(join(worktree, 'package.json'), '{"edited":true}\n')
    writeFileSync(join(worktree, 'new file.txt'), 'untracked\n')
    await expect(trials.use(attemptId)).rejects.toMatchObject({ code: 'refused' })

    const { task, keptBranch } = await trials.stop(attemptId)
    expect(keptBranch).toBe(task)
    expect(git('show', `${task}:committed.txt`)).toBe('committed')
    expect(git('show', `${task}:package.json`)).toBe('{"edited":true}')
    expect(git('show', `${task}:new file.txt`)).toBe('untracked')
    expect(leftovers(last())).toMatchObject({ worktree: false, privateFolder: false, run: false })
  })

  it('keeps a scratch file that someone changed', async () => {
    const { attemptId, worktree } = await begin('leaves-scratch')
    const text = '// This file was automatically generated by TanStack Router.\nmy notes\n'
    writeFileSync(join(worktree, SCRATCH), text)
    await expect(trials.use(attemptId)).rejects.toThrow('have changed')
    const { keptBranch } = await trials.stop(attemptId)
    expect(git('show', `${keptBranch}:${SCRATCH}`)).toBe(text.trim())
  })

  it('leaves uncommitted developer work where it is', async () => {
    fixture.setBehaviour(main, 'works')
    const commit = git('rev-parse', 'HEAD')
    writeFileSync(join(main, 'package.json'), '{"mine":true}\n')
    writeFileSync(join(main, 'mine.txt'), 'mine\n')
    await expect(trials.start({ owner: 'synthetic' })).rejects.toThrow('uncommitted work')
    const { attemptId, worktree } = await trials.start({ owner: 'synthetic', commit })
    expect(existsSync(join(worktree, 'mine.txt'))).toBe(false)
    await trials.stop(attemptId)
    expect(git('status', '--porcelain')).toBe('M package.json\n?? mine.txt')
    expect(readFileSync(join(main, 'mine.txt'), 'utf8')).toBe('mine\n')
  })

  it('recovers a start that was killed, with its server, and leaves a running neighbour alone', async () => {
    const neighbour = await begin('works')
    fixture.setBehaviour(main, 'never-listens')
    const command = spawn(process.execPath, [CLI, 'start'], {
      cwd: main, stdio: 'ignore', env: { ...process.env, INFEROS_WORKSHOP_STATE: registry.folder },
    })
    const startedRun = () => registry.list().find(({ runId, servers }) => runId !== neighbour.runId && servers.length > 0)
    while (!startedRun()) await sleep(50)
    const run = startedRun()
    if (!run) throw new Error('no run')
    command.kill('SIGKILL')
    await once(command, 'exit')
    expect(run.servers.every(isRunning)).toBe(true)
    writeFileSync(join(run.worktree, 'mine.txt'), 'written while it was starting\n')

    expect(await trials.recover()).toEqual([
      { attemptId: neighbour.attemptId, result: 'in_use' }, { attemptId: last().attemptId, result: 'reclaimed' },
    ])
    expect(ownedProcesses(run.servers, run.worktree)).toEqual([])
    const { task, keptBranch } = last()
    expect(last()).toMatchObject({ status: 'closed', outcome: 'interrupted', runId: run.runId, logs: [{ name: 'server.log' }] })
    expect(keptBranch).toBe(task)
    expect(git('show', `${task}:mine.txt`)).toBe('written while it was starting')
    expect(await trials.use(neighbour.attemptId)).toEqual(neighbour)
  })
})
