// Runs the real command against a small stand-in for run-local in throwaway worktrees.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { createServer } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { serverCommands } from './commands.ts'
import { z } from 'zod'
import { createFixture, type Answer } from './fixture/repository.ts'
import { identify, isRunning, ownedProcesses } from './processes.ts'

const run = z.object({
  runId: z.string(), worktreeId: z.string(), worktree: z.string(), candidateCommit: z.string(), clean: z.boolean(),
  current: z.boolean().nullable(), owner: z.string(), url: z.string(), apiUrl: z.string(), health: z.string(),
  reason: z.string().nullable(), ports: z.object({ workshop: z.number(), backend: z.number() }), reused: z.boolean().optional(),
})
const parse = ({ out, err }: Answer) => {
  if (out === '') throw new Error(err)
  return run.parse(JSON.parse(out))
}
const listed = ({ out }: Answer) => z.array(run).parse(JSON.parse(out))

// One for all tests, which run together, so that they also compete for ports the way real worktrees do.
let fixture: ReturnType<typeof createFixture>
beforeAll(() => { fixture = createFixture() })
afterAll(() => fixture.dispose(), 60_000)

const call = (worktree: string, ...args: string[]) => fixture.begin(worktree, ...args).done
const start = (worktree: string, ...args: string[]) => call(worktree, 'start', '--json', ...args)
const status = async (worktree: string) => parse(await call(worktree, 'status', '--json'))
const answers = (url: string) => fetch(url).then((reply) => reply.ok, () => false)

it('limits optional file polling to the selected built run', () => {
  const details = { worktree: '/sample', ports: { workshop: 8800, backend: 8801 } }
  const environments = (mode: 'built' | 'hot') => serverCommands({ ...details, mode }, '/run').map(x => x.env)
  try {
    vi.stubEnv('INFEROS_WORKSHOP_POLLING', '1')
    expect(environments('built')[0]).toMatchObject({ CHOKIDAR_USEPOLLING: 'true', CHOKIDAR_INTERVAL: '3000' })
    for (const env of environments('hot')) expect(env).not.toHaveProperty('CHOKIDAR_USEPOLLING')
    vi.stubEnv('INFEROS_WORKSHOP_POLLING', undefined)
    expect(environments('built')[0]).not.toHaveProperty('CHOKIDAR_USEPOLLING')
  } finally { vi.unstubAllEnvs() }
})

describe.skipIf(process.platform !== 'linux')('workshop launcher', { timeout: 90_000 }, () => {
  it.concurrent('runs two worktrees started at once, and stopping one leaves the other working', async () => {
    const [a, b] = [fixture.addWorktree(), fixture.addWorktree()]
    const [runA, runB] = (await Promise.all([start(a, '--owner', 'agent-a'), start(b, '--owner', 'agent-b')])).map(parse)
    if (!runA || !runB) throw new Error('two runs expected')

    expect(runA).toMatchObject({ health: 'healthy', owner: 'agent-a', worktree: a, clean: true, current: true })
    expect(runB).toMatchObject({ health: 'healthy', owner: 'agent-b', worktree: b })
    expect(runA.candidateCommit).not.toBe(runB.candidateCommit)
    expect(runA.ports.workshop).not.toBe(runB.ports.workshop)
    expect(listed(await call(a, 'list', '--json')).map(({ runId }) => runId)).toEqual(expect.arrayContaining([runA.runId, runB.runId]))

    expect((await call(a, 'stop')).code).toBe(0)
    expect(await answers(runA.url)).toBe(false)
    expect(await status(b)).toMatchObject({ runId: runB.runId, health: 'healthy' })
    expect(await answers(runB.url)).toBe(true)
  })

  it.concurrent('starts the server again when another one took its debugging port, but not for ever', async () => {
    const [once, always] = [fixture.addWorktree('loses-port-once'), fixture.addWorktree('loses-port')]
    const tries = (worktree: string) => readFileSync(`${worktree}/node_modules/tries`, 'utf8').length
    expect((await start(once)).code).toBe(0)
    expect(tries(once)).toBe(2)
    expect(await status(once)).toMatchObject({ health: 'healthy' })
    const failed = await start(always)
    expect(failed).toMatchObject({ code: 1, err: expect.stringContaining('Everything it started was stopped') })
    expect(tries(always)).toBe(3)
  })

  it.concurrent('gives each child its own addresses and nothing else from the shell', async () => {
    const { url, runId } = parse(await start(fixture.addWorktree()))
    const env = z.record(z.string(), z.string()).parse(await (await fetch(`${url}/environment`)).json())
    expect(env).toMatchObject({ PUBLIC_BASE_URL: url, CFOS_API_URL: url, pnpm_config_frozen_lockfile: 'true' })
    expect(env['TSR_TMP_DIR']).toContain(runId + '/router-tmp')
    expect(env).not.toHaveProperty('INFEROS_WORKSHOP_STATE')
  })

  it.concurrent('points `run` at its own instance, and runs nothing without one', async () => {
    const [a, b] = [fixture.addWorktree(), fixture.addWorktree()]
    const { url } = parse(await start(a))
    const print = ['run', '--', process.execPath, '-p', 'process.env.CFOS_API_URL']
    expect(await call(a, ...print)).toMatchObject({ code: 0, out: `${url}\n` })
    expect(await call(b, ...print)).toMatchObject({ code: 1, out: '' })
  })

  it.concurrent('starts once when the same worktree is started twice', async () => {
    const a = fixture.addWorktree()
    const both = (await Promise.all([start(a), start(a)])).map(parse)
    expect(new Set(both.map(({ runId }) => runId)).size).toBe(1)
    expect(both.map(({ reused }) => reused).toSorted()).toEqual([false, true])
    expect(parse(await start(a))).toMatchObject({ runId: both[0]?.runId, reused: true })
  })

  it.concurrent('refuses to reuse a run of another commit, and says so in its status', async () => {
    const a = fixture.addWorktree()
    const first = parse(await start(a))
    fixture.commitFiles(a, { 'later.txt': 'later' })
    expect(await start(a)).toMatchObject({ code: 1, err: expect.stringContaining('is checked out') })
    expect(await status(a)).toMatchObject({ runId: first.runId, candidateCommit: first.candidateCommit, current: false })
    expect(await call(a, 'run', '--', process.execPath, '-p', 'process.env.CFOS_API_URL')).toMatchObject({ code: 1, out: '' })
  })

  // Alone, because a port taken in the middle of another test's start would rightly fail that start.
  it('skips a port in use, refuses it when asked for by number, and leaves its holder alone', async () => {
    const a = fixture.addWorktree()
    const { ports } = parse(await start(a))
    await call(a, 'stop')
    const stranger = createServer().listen(ports.workshop, '127.0.0.1')
    await once(stranger, 'listening')
    try {
      expect(await start(a, '--port', String(ports.workshop))).toMatchObject({ code: 1, err: expect.stringContaining('already in use') })
      expect(parse(await start(a)).ports.workshop).not.toBe(ports.workshop)
      expect(stranger.listening).toBe(true)
    } finally {
      stranger.close()
    }
  })

  it.concurrent('refuses the default server\'s port', async () => {
    expect(await start(fixture.addWorktree(), '--port', '8787')).toMatchObject({ code: 1, out: '' })
  })

  it.concurrent.each([
    ['build-fails', '60', 'ended before it was ready'],
    ['wrong-app', '15', 'the page gave an unexpected answer'],
    ['never-listens', '3', 'nothing is listening'],
    ['changes-lockfile', '60', 'pnpm-lock.yaml changed'],
  ] as const)('stops everything it started when startup goes wrong (%s), and can start again', async (behaviour, timeout, reason) => {
    const a = fixture.addWorktree(behaviour)
    expect(await start(a, '--timeout', timeout)).toMatchObject({ code: 1, out: '', err: expect.stringContaining(reason) })
    expect(processesIn(a)).toEqual([])
    expect(await call(a, 'status', '--json')).toMatchObject({ code: 1, out: 'null\n' })

    fixture.setBehaviour(a, 'works')
    expect(parse(await start(a)).health).toBe('healthy')
  })

  it.concurrent('cleans up when start is interrupted', async () => {
    const a = fixture.addWorktree('never-listens')
    const { child, done } = fixture.begin(a, 'start')
    await expect.poll(() => processesIn(a).length, { timeout: 40_000 }).toBeGreaterThan(1)
    child.kill('SIGINT')
    expect(await done).toMatchObject({ code: 1, err: expect.stringContaining('cancelled') })
    expect(processesIn(a)).toEqual([])
  })

  it.concurrent('lets stop end a start that is still waiting', async () => {
    const a = fixture.addWorktree('never-listens')
    const { done } = fixture.begin(a, 'start')
    await expect.poll(() => processesIn(a).length, { timeout: 40_000 }).toBeGreaterThan(1)
    expect((await call(a, 'stop')).code).toBe(0)
    expect((await done).code).toBe(1)
    expect(processesIn(a)).toEqual([])
  })

  it.concurrent('stops a tree that ignores SIGTERM, but no other process in the same worktree', async () => {
    const a = fixture.addWorktree('ignores-sigterm')
    const editor = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: a, stdio: 'ignore' })
    try {
      parse(await start(a))
      expect((await call(a, 'stop')).code).toBe(0)
      expect(processesIn(a)).toEqual([editor.pid])
    } finally {
      editor.kill()
    }
  })

  it.concurrent('refuses to stop a run by the wrong id', async () => {
    const [a, b] = [fixture.addWorktree(), fixture.addWorktree()]
    const [runA] = (await Promise.all([start(a), start(b)])).map(parse)
    expect((await call(b, 'stop', '--run', runA?.runId ?? '')).code).toBe(1)
    expect((await status(a)).health).toBe('healthy')
    expect((await status(b)).health).toBe('healthy')
  })

  it.concurrent('reports a run whose processes died, and replaces it on the next start', async () => {
    const a = fixture.addWorktree()
    const { runId } = parse(await start(a))
    for (const pid of processesIn(a)) process.kill(pid, 'SIGKILL')
    expect(await status(a)).toMatchObject({ runId, health: 'exited' })
    expect(parse(await start(a)).runId).not.toBe(runId)
  })

  it.concurrent('still finds the server when only its parent died', async () => {
    const a = fixture.addWorktree()
    const { url } = parse(await start(a))
    const [leader] = processesIn(a)
    if (leader === undefined) throw new Error('no leader')
    process.kill(leader, 'SIGKILL')
    expect((await status(a)).health).toBe('healthy')
    expect((await call(a, 'stop')).code).toBe(0)
    expect(await answers(url)).toBe(false)
  })

  it.concurrent('hides paths and owners with --redact', async () => {
    const a = fixture.addWorktree()
    await start(a, '--owner', 'someone')
    for (const format of [[], ['--json']]) {
      const { out } = await call(a, 'list', '--redact', ...format)
      expect(out).toContain('healthy')
      expect(out).not.toContain(fixture.folder)
      expect(out).not.toContain('someone')
    }
  })

  it.concurrent('does not take a reused process number for its own', () => {
    const self = identify(process.pid)
    if (!self) throw new Error('cannot read /proc')
    expect(isRunning(self)).toBe(true)
    const earlier = { ...self, startTime: '1' }
    expect(isRunning(earlier)).toBe(false)
    expect(ownedProcesses([earlier], '/')).toEqual([])
  })
})

/** Found by folder, not by the launcher's own bookkeeping, and without the launcher itself. Lowest number first. */
function processesIn(worktree: string): number[] {
  return readdirSync('/proc').filter((name) => /^\d+$/.test(name)).map(Number).toSorted((a, b) => a - b).filter((pid) => {
    try {
      return readlinkSync(`/proc/${pid}/cwd`) === worktree && !readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('workshop-launch/cli.ts')
    } catch {
      return false
    }
  })
}
