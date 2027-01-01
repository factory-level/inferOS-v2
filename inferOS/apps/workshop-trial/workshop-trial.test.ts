// Simulated: no Git worktree, install or Workshop is made. The host below keeps them as plain folders and maps.
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { identify, isRunning, processScope } from '../workshop-launch/processes.ts'
import { openRegistry, type Registry } from '../workshop-launch/registry.ts'
import { worktreeIdOf } from '../workshop-launch/worktree.ts'
import { run, type Command } from './commands.ts'
import { openLedger, type AttemptRecord } from './ledger.ts'
import { openWorkshopTrials, type Hooks } from './trials.ts'

const HEAD = 'a'.repeat(40)
const OTHER = 'b'.repeat(40)
const GONE = { pid: 2 ** 22 + 1, startTime: '1' }

function createHost(folder: string, registry: Registry) {
  const main = join(folder, 'main')
  mkdirSync(join(main, '.git'), { recursive: true })
  writeFileSync(join(main, 'work.txt'), 'uncommitted developer work')
  const refs = new Map<string, string>()
  const checkouts = new Map<string, string>()
  const edited = new Set<string>()
  const commands: Command[] = []
  /** Replaces one step, by the name of its command. */
  const instead = new Map<string, (command: Command) => Promise<string>>()
  let port = 8800

  function git(args: string[], cwd: string): string {
    const last = args.at(-1) ?? ''
    if (last === '--git-common-dir') return join(main, '.git')
    if (last === '--show-toplevel') return cwd
    if (args[0] === 'rev-parse') return last === 'HEAD^{commit}' ? HEAD : OTHER
    if (args[0] === 'for-each-ref') return refs.get(last) ?? ''
    if (args[0] === 'status') return edited.has(cwd) ? ' M edited.txt' : ''
    return [...checkouts].map(([task, path]) => `worktree ${path}\0HEAD ${HEAD}\0branch refs/heads/${task}`).join('\0\0')
  }

  function task([verb, name = '', ...flags]: string[]): string {
    const path = join(folder, 'main-worktrees', name)
    const names = [`refs/heads/${name}`, `refs/inferos/base/${name}`]
    if (verb === 'start') {
      mkdirSync(path, { recursive: true })
      writeFileSync(join(path, '.git'), 'gitdir: simulated')
      checkouts.set(name, path)
      for (const ref of names) refs.set(ref, flags[1] ?? '')
    } else {
      rmSync(path, { recursive: true })
      checkouts.delete(name)
      if (flags.includes('--discard')) for (const ref of names) refs.delete(ref)
    }
    return ''
  }

  function launch({ cwd }: Command): string {
    const self = identify(process.pid)
    if (!self) throw new Error('no /proc')
    const now = new Date().toISOString()
    const record = {
      runId: randomUUID(), worktreeId: worktreeIdOf(cwd), worktree: cwd, clean: true, owner: 'synthetic', mode: 'built' as const,
      candidateCommit: refs.get(`refs/heads/${cwd.split('/').at(-1)}`) ?? '', ports: { workshop: port, backend: port++ },
      startedAt: now, readyAt: now, ...processScope(), launcher: self, servers: [],
    }
    registry.reserve(record, () => false)
    mkdirSync(registry.runFolder(record.runId), { recursive: true })
    writeFileSync(join(registry.runFolder(record.runId), 'server.log'), 'synthetic log')
    return JSON.stringify({ ...record, reused: false })
  }

  const hooks: Hooks = {
    async run(command) {
      commands.push(command)
      const replacement = instead.get(command.name)
      if (replacement) return replacement(command)
      const [program, first = '', ...rest] = command.argv
      if (program === 'git') return `${git(rest, command.cwd)}\n`
      if (first.endsWith('task.ts')) return task(rest)
      return first.endsWith('workshop-launch/cli.ts') ? launch(command) : ''
    },
    async runStatus(_, path) {
      const found = registry.find(worktreeIdOf(path))
      if (!found) return undefined
      const url = `http://localhost:${found.ports.workshop}`
      return { ...found, url, apiUrl: url, current: !edited.has(path), health: 'healthy', reason: null, logs: '' }
    },
    async stopRun(_, { path, runId }) {
      const found = registry.find(worktreeIdOf(path))
      if (found?.runId !== runId || runId === undefined) throw new Error('not this run')
      registry.remove(runId)
      return runId
    },
  }
  return { main, refs, checkouts, edited, commands, instead, hooks }
}

describe.skipIf(process.platform !== 'linux')('disposable Workshops', () => {
  let folder: string
  let registry: Registry
  let host: ReturnType<typeof createHost>
  let trials: Awaited<ReturnType<typeof openWorkshopTrials>>
  const open = () => openWorkshopTrials({ repository: host.main, registry, hooks: host.hooks })
  const only = (): AttemptRecord => {
    const [record] = trials.list()
    if (!record) throw new Error('no attempt')
    return record
  }
  /** Writes what a crash at some moment would have left in the book. */
  const rewrite = (attemptId: string, change: Partial<AttemptRecord>) => {
    using ledger = openLedger(join(folder, 'workshop-trials'), join(host.main, '.git'))
    const record = ledger.find(attemptId)
    if (!record) throw new Error('no attempt')
    ledger.update(record, change)
  }

  beforeEach(async () => {
    folder = realpathSync(mkdtempSync(join(tmpdir(), 'trial-test-')))
    vi.stubEnv('TMPDIR', folder)
    vi.stubEnv('CLOUDFLARE_API_TOKEN', 'synthetic-token')
    registry = openRegistry(join(folder, 'launch'))
    host = createHost(folder, registry)
    trials = await open()
  })
  afterEach(() => {
    trials[Symbol.dispose]()
    registry[Symbol.dispose]()
    vi.unstubAllEnvs()
    rmSync(folder, { recursive: true, force: true })
  })

  it('separates two attempts at one revision and a third at another, and stops one alone', async () => {
    const [a, b, c] = await Promise.all([
      trials.start({ owner: 'synthetic' }), trials.start({ owner: 'synthetic' }), trials.start({ owner: 'synthetic', commit: OTHER }),
    ])
    expect([a.commit, b.commit, c.commit]).toEqual([HEAD, HEAD, OTHER])
    const separate = (pick: (attempt: typeof a) => unknown) => expect(new Set([a, b, c].map(pick)).size).toBe(3)
    for (const key of ['attemptId', 'runId', 'worktree', 'url', 'browserProfile'] as const) separate((attempt) => attempt[key])
    for (const key of ['HOME', 'TMPDIR', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'CFOS_API_URL']) separate(({ env }) => env[key])

    for (const [name, { worktree, browserProfile }] of Object.entries({ a, b, c })) {
      writeFileSync(join(worktree, 'marker'), name)
      writeFileSync(join(browserProfile, 'cookie'), name)
    }
    expect(await trials.stop(a.attemptId)).toMatchObject({
      status: 'closed', outcome: 'stopped', keptBranch: null, logs: [{ name: 'server.log', bytes: 13 }],
    })
    expect([existsSync(a.worktree), existsSync(a.env['HOME'] ?? '')]).toEqual([false, false])
    for (const [name, attempt] of Object.entries({ b, c })) {
      expect(readFileSync(join(attempt.worktree, 'marker'), 'utf8')).toBe(name)
      expect(readFileSync(join(attempt.browserProfile, 'cookie'), 'utf8')).toBe(name)
      expect(await trials.use(attempt.attemptId)).toEqual(attempt)
    }
    expect(readFileSync(join(host.main, 'work.txt'), 'utf8')).toBe('uncommitted developer work')
  })

  it('gives installs and servers no personal settings, and lets only a named commit ignore uncommitted work', async () => {
    await trials.start({ owner: 'synthetic' })
    await trials.start({ owner: 'synthetic', commit: OTHER })
    const inWorktrees = host.commands.filter(({ name }) => name === 'installing' || name === 'starting the Workshop')
    expect(inWorktrees).toHaveLength(4)
    for (const { env } of inWorktrees) {
      expect(env).not.toHaveProperty('CLOUDFLARE_API_TOKEN')
      expect(env).toMatchObject({
        HOME: expect.stringContaining('inferos-trial-'), pnpm_config_package_import_method: 'copy',
        pnpm_config_cache_dir: join(folder, 'workshop-trials/packages/pnpm-cache'),
      })
    }
    const created = host.commands.filter(({ name }) => name === 'creating the worktree').map(({ argv }) => argv.includes('--leave-dirty'))
    expect(created).toEqual([false, true])
  })

  it('keeps source edits on the branch', async () => {
    const { attemptId, worktree } = await trials.start({ owner: 'synthetic' })
    host.edited.add(worktree)
    await expect(trials.use(attemptId)).rejects.toThrow('another run or revision')
    const { task, keptBranch } = await trials.stop(attemptId)
    expect(keptBranch).toBe(task)
    expect(host.refs.get(`refs/heads/${task}`)).toBe(HEAD)
    expect(existsSync(worktree)).toBe(false)
  })

  it.each(['creating the worktree', 'installing', 'starting the Workshop'])('cleans up when cancelled while %s', async (name) => {
    const cancel = new AbortController()
    host.instead.set(name, async ({ signal }) => {
      cancel.abort()
      signal.throwIfAborted()
      return ''
    })
    await expect(trials.start({ owner: 'synthetic', signal: cancel.signal })).rejects.toMatchObject({ code: 'cancelled' })
    expect(only()).toMatchObject({ status: 'closed', outcome: 'cancelled' })
    expect([host.checkouts.size, host.refs.size, registry.list().length, existsSync(only().privateFolder)]).toEqual([0, 0, 0, false])
  })

  it('tells a timeout, a full disk and a failed build apart', async () => {
    host.instead.set('installing', ({ signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason))
    }))
    await expect(trials.start({ owner: 'synthetic', timeoutMs: 200 })).rejects.toMatchObject({ code: 'timed_out' })
    host.instead.set('installing', async () => { throw new Error('ENOSPC: no space left on device') })
    await expect(trials.start({ owner: 'synthetic' })).rejects.toMatchObject({ code: 'resource_failure' })
    host.instead.set('installing', async () => { throw new Error('build failed') })
    await expect(trials.start({ owner: 'synthetic' })).rejects.toMatchObject({ code: 'setup_failed' })
    expect(host.checkouts.size).toBe(0)
  })

  it('recovers interrupted attempts and the command they ran, and leaves the ones in use', async () => {
    const [crashed, neighbour, detached] = [
      await trials.start({ owner: 'synthetic' }), await trials.start({ owner: 'synthetic' }),
      await trials.start({ owner: 'synthetic', outlivesManager: true }),
    ]
    const orphan = spawn('sleep', ['60'], { detached: true, stdio: 'ignore', cwd: crashed.worktree })
    const command = identify(orphan.pid ?? 0)
    if (!command) throw new Error('sleep did not start')
    // It ended before it wrote down its worktree and run.
    rewrite(crashed.attemptId, { status: 'starting', manager: GONE, command, worktree: null, runId: null })
    rewrite(detached.attemptId, { manager: GONE })

    expect(await trials.recover()).toEqual([
      { attemptId: crashed.attemptId, result: 'reclaimed' },
      { attemptId: neighbour.attemptId, result: 'in_use' }, { attemptId: detached.attemptId, result: 'in_use' },
    ])
    expect(isRunning(command)).toBe(false)
    expect(only()).toMatchObject({ outcome: 'interrupted', status: 'closed' })
    expect(registry.list().map(({ runId }) => runId).toSorted()).toEqual([neighbour.runId, detached.runId].toSorted())
  })

  it('leaves a start in progress and an attempt of another sandbox alone', async () => {
    const { attemptId, worktree } = await trials.start({ owner: 'synthetic' })
    rewrite(attemptId, { status: 'starting' })
    await expect(trials.stop(attemptId)).rejects.toMatchObject({ code: 'refused' })
    rewrite(attemptId, { status: 'ready', pidNamespace: 'pid:[1]' })
    await expect(trials.stop(attemptId)).rejects.toMatchObject({ code: 'refused' })
    expect(await trials.recover()).toEqual([{ attemptId, result: 'unverifiable' }])
    expect(existsSync(worktree)).toBe(true)
  })

  it('holds a private folder that was replaced, and finishes once it is back', async () => {
    const { attemptId } = await trials.start({ owner: 'synthetic' })
    const { privateFolder } = only()
    renameSync(privateFolder, `${privateFolder}-moved`)
    mkdirSync(privateFolder)
    writeFileSync(join(privateFolder, 'unrelated'), '')
    await expect(trials.stop(attemptId)).rejects.toMatchObject({ code: 'held' })
    expect(existsSync(join(privateFolder, 'unrelated'))).toBe(true)
    rmSync(privateFolder, { recursive: true })
    renameSync(`${privateFolder}-moved`, privateFolder)
    expect(await trials.recover()).toEqual([{ attemptId, result: 'reclaimed' }])
    expect(only()).toMatchObject({ status: 'closed', outcome: 'stopped' })
  })

  it('never removes a folder that is no longer its worktree', async () => {
    const { attemptId, worktree } = await trials.start({ owner: 'synthetic' })
    host.checkouts.clear()
    await expect(trials.stop(attemptId)).rejects.toMatchObject({ code: 'held' })
    expect(existsSync(worktree)).toBe(true)
    expect(host.commands.some(({ argv }) => argv.includes('abandon'))).toBe(false)
  })

  it('does not touch a task that has its name already', async () => {
    const run = host.hooks.run
    host.hooks.run = async (command) => command.argv.includes('for-each-ref') ? `${OTHER}\n` : run(command)
    trials[Symbol.dispose]()
    trials = await open()
    await expect(trials.start({ owner: 'synthetic' })).rejects.toThrow('already exists')
    expect(only()).toMatchObject({ status: 'closed', ownsTask: false })
    expect(host.commands.some(({ argv }) => argv.includes('abandon'))).toBe(false)
  })

  it('refuses unknown attempts, other folders and other repositories', async () => {
    await expect(trials.stop(randomUUID())).rejects.toMatchObject({ code: 'refused' })
    const at = (stateFolder: string) => openWorkshopTrials({ repository: host.main, registry, hooks: host.hooks, stateFolder })
    await expect(at(join(folder, 'launch'))).rejects.toThrow('holds other files')
    await expect(at(join(host.main, 'state'))).rejects.toThrow('outside the checkout')
    expect(() => openLedger(join(folder, 'workshop-trials'), '/another/.git')).toThrow('another repository')
  })
})

describe.skipIf(process.platform !== 'linux')('run', () => {
  const node = (script: string, signal: AbortSignal, onStart: Command['onStart'] = () => undefined) =>
    run({ name: 'script', argv: [process.execPath, '-e', script], cwd: tmpdir(), env: {}, signal, onStart })

  it('returns the output, or an error that has it', async () => {
    const { signal } = new AbortController()
    expect(await node('console.log("done")', signal)).toBe('done\n')
    await expect(node('console.error("broken"); process.exit(3)', signal)).rejects.toThrow('script failed (3): broken')
    await expect(run({ name: 'nothing', argv: ['/no/such/program'], cwd: tmpdir(), env: {}, signal })).rejects.toThrow('ENOENT')
  })

  it('ends the command and its children when interrupted', async () => {
    const cancel = new AbortController()
    let id: { pid: number; startTime: string } | undefined
    const script = 'const { pid } = require("node:child_process").spawn("sleep", ["60"]); console.error("child", pid)'
    const ended = node(script, cancel.signal, (started) => { id = started })
    setTimeout(() => cancel.abort(), 1_000)
    const message = await ended.then(() => '', (error: unknown) => String(error))
    const child = Number(/child (\d+)/.exec(message)?.[1])
    expect(message).toContain('was interrupted')
    expect(id && isRunning(id)).toBe(false)
    expect(child).toBeGreaterThan(0)
    expect(identify(child)).toBeUndefined()
  })
})
