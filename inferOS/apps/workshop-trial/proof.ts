// Run as inferOS/docs/workshop-trial.md says: prove(<clean checkout>, <other commit>, () => import('playwright')).
// Three real Workshops with the same account and workspace names and different values. Takes about 15 minutes.
// Prints one line per check. Returns 0 if all held, 1 if one did not, and 2 if it could not finish.
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { workshopCli, type RunCli } from '../workshop-journey/observer.ts'
import { ownedProcesses } from '../workshop-launch/processes.ts'
import { openRegistry } from '../workshop-launch/registry.ts'
import { openWorkshopTrials, type Attempt, type AttemptRecord } from './trials.ts'

const LAUNCH_CLI = join(import.meta.dirname, '../workshop-launch/cli.ts')
const TRIAL_CLI = join(import.meta.dirname, 'cli.ts')
const OWNER = 'dev'
const GUEST = 'guest'

const workspace = z.object({ id: z.string(), title: z.string() })
const account = z.object({ id: z.string(), name: z.string() })
const collaborators = z.array(z.object({ profile: z.object({ id: z.string() }) }))
/** The part of Playwright used here. `@inferos/core` has no Playwright, so it comes from the package that does. */
type Page = { goto(url: string): Promise<unknown>; title(): Promise<string>; evaluate(script: string): Promise<unknown> }
type Context = { newPage(): Promise<Page>; close(): Promise<void> }
export type Playwright = { chromium: { launchPersistentContext(folder: string, options: { headless: boolean; env: Record<string, string> }): Promise<Context> } }

/** Three real Workshops, one after a crash and one after a reset, and what is left of them. */
export async function prove(repository: string, other: string, playwright: () => Promise<Playwright>): Promise<number> {
  let failed = 0
  function check(what: string, holds: boolean, seen: unknown = ''): void {
    if (!holds) failed++
    console.log(`${holds ? 'ok  ' : 'FAIL'} ${what}${seen === '' ? '' : `: ${typeof seen === 'string' ? seen : JSON.stringify(seen)}`}`)
  }
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
  const git = (...args: string[]) => execFileSync('git', ['--no-optional-locks', ...args], { cwd: repository, encoding: 'utf8' }).trim()
  const refused = (work: Promise<unknown>) => work.then(() => false, () => true)
  /** Shared pages are counted once, among the processes that share them. */
  const memoryOf = (attempt: Attempt) => ownedProcesses(serversOf(attempt), attempt.worktree).reduce((sum, { pid }) => {
    try {
      return sum + Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))?.[1] ?? 0) / 1_024
    } catch {
      return sum
    }
  }, 0)
  async function timed<T>(what: string, work: Promise<T>): Promise<T> {
    const from = performance.now()
    const result = await work
    console.log(`     ${what} took ${Math.round((performance.now() - from) / 1_000)} s`)
    return result
  }

  using registry = openRegistry()
  using trials = await openWorkshopTrials({ repository, registry })
  const recordOf = (attemptId: string): AttemptRecord => {
    const record = trials.list().find((entry) => entry.attemptId === attemptId)
    if (!record) throw new Error(`no attempt ${attemptId}`)
    return record
  }
  const serversOf = ({ runId }: Attempt) => registry.list().find((run) => run.runId === runId)?.servers ?? []

  /** The same accounts everywhere. Only the values differ: the name shown for `dev`, and the title of its workspace. */
  async function fill(attempt: Attempt, value: string) {
    const password = randomUUID()
    const as = (owner: string): RunCli => workshopCli({ url: attempt.url, owner }, password)
    const [dev, guest] = [as(OWNER), as(GUEST)]
    for (const [run, name] of [[dev, OWNER], [guest, GUEST]] as const) await run(['create-account', name])
    await dev(['set-own-display-name', value])
    const space = workspace.parse(JSON.parse(await dev(['new-workspace', 'get-metadata'])))
    await dev(['open-workspace', space.id, 'set-title', value])
    await dev(['open-workspace', space.id, 'add-collaborator', GUEST, '"workspace"'])
    return {
      password,
      /** The record with the same key in every instance, then the one with its own. */
      read: async () => {
        const { id, name } = account.parse(JSON.parse(await dev(['whoami'])))
        return [id, name, workspace.parse(JSON.parse(await dev(['open-workspace', space.id, 'get-metadata']))).title]
      },
      guestReads: async () => workspace.parse(JSON.parse(await guest(['open-workspace', space.id, 'get-metadata']))).title,
      async revoke() {
        const [found] = collaborators.parse(JSON.parse(await dev(['open-workspace', space.id, 'list-collaborators'])))
        await dev(['open-workspace', space.id, 'remove-collaborator', found?.profile.id ?? '', '[]'])
      },
    }
  }

  /** Opens every attempt's page at once, each with its own profile, and returns the marker each can see before and after. */
  async function browse(attempts: readonly Attempt[]): Promise<unknown[]> {
    const { chromium } = await playwright()
    return Promise.all(attempts.map(async ({ url, env, browserProfile, attemptId }) => {
      const context = await chromium.launchPersistentContext(browserProfile, { headless: true, env })
      try {
        const page = await context.newPage()
        await page.goto(url)
        const read = '[document.cookie.match(/marker=([^;]*)/)?.[1] ?? null, localStorage.getItem("marker")]'
        const before = await page.evaluate(read)
        await page.evaluate(`document.cookie = "marker=${attemptId}"; localStorage.setItem("marker", "${attemptId}")`)
        return { title: await page.title(), before, after: await page.evaluate(read), own: [attemptId, attemptId] }
      } finally {
        await context.close()
      }
    }))
  }

  /** What is left of a closed attempt on this computer, apart from a branch it kept on purpose. */
  function leftovers({ worktree, privateFolder, runId, task, keptBranch }: AttemptRecord): string[] {
    const inside = readdirSync('/proc').filter((pid) => /^\d+$/.test(pid)).filter((pid) => {
      try {
        const text = readFileSync(`/proc/${pid}/cmdline`, 'utf8')
        return text.includes(privateFolder) || (worktree !== null && text.includes(worktree))
      } catch {
        return false
      }
    })
    return [
      ...inside.map((pid) => `process ${pid}`), ...[worktree, privateFolder].filter((path) => path !== null && existsSync(path)).map(String),
      ...registry.list().filter((run) => run.runId === runId).map(() => 'launcher record'),
      ...(keptBranch ? [] : git('for-each-ref', '--format=%(refname)', `refs/heads/${task}`, `refs/inferos/base/${task}`).split('\n').filter(Boolean)),
    ]
  }

  async function main(): Promise<void> {
    const statusBefore = git('status', '--porcelain')
    const a = await timed('cold start of a', trials.start({ owner: 'synthetic' }))
    const [b, c] = await timed('starting b and c together', Promise.all([
      trials.start({ owner: 'synthetic' }), trials.start({ owner: 'synthetic', commit: other }),
    ]))
    check('a and b share a commit, c has another', a.commit === b.commit && c.commit !== a.commit, [a, b, c].map(({ commit }) => commit.slice(0, 9)))
    check('three addresses', new Set([a, b, c].map(({ url }) => url)).size === 3, [a, b, c].map(({ url }) => url))

    const [inA, inB, inC] = [await fill(a, 'value a'), await fill(b, 'value b'), await fill(c, 'value c')]
    const readAll = async () => [await inA.read(), await inB.read(), await inC.read()]
    const expected = ['value a', 'value b', 'value c'].map((value) => [OWNER, value, value])
    check('the same account holds another value in each', same(await readAll(), expected), await readAll())
    console.log(`     memory of each: ${[a, b, c].map((attempt) => `${Math.round(memoryOf(attempt))} MiB`).join(', ')}`)
    check('the password of a does not open b', await refused(workshopCli({ url: b.url, owner: OWNER }, inA.password)(['whoami'])))

    const pages = z.array(z.object({ title: z.string(), before: z.array(z.unknown()), after: z.unknown(), own: z.unknown() })).parse(await browse([a, b, c]))
    check('each browser opens its page with an empty profile and keeps its own marker',
      pages.every(({ title, before, after, own }) => title === 'Cloudflare OS' && same(before, [null, null]) && same(after, own)))

    check('the guest can read all three', same([await inA.guestReads(), await inB.guestReads(), await inC.guestReads()], ['value a', 'value b', 'value c']))
    await inA.revoke()
    check('after a revokes the guest, only a refuses', await refused(inA.guestReads()) && await inB.guestReads() === 'value b' && await inC.guestReads() === 'value c')

    const launcher = (...args: string[]) => execFileSync(process.execPath, [LAUNCH_CLI, ...args, '--worktree', b.worktree],
      { cwd: b.worktree, env: { ...b.env, INFEROS_WORKSHOP_STATE: registry.folder }, encoding: 'utf8', stdio: 'pipe' })
    launcher('stop', '--run', b.runId)
    check('a and c answer while b is down', same([await inA.read(), await inC.read()], [expected[0], expected[2]]))
    launcher('start', '--port', new URL(b.url).port)
    check('b has its value and grant after a restart', same(await inB.read(), expected[1]) && await inB.guestReads() === 'value b')
    check('the restarted server is no longer the run of attempt b', await refused(trials.use(b.attemptId)))
    check('nothing was written by the refusal', same(await readAll(), expected))
    check('stopping attempt b is held, and the server it did not start goes on',
      await refused(trials.stop(b.attemptId)) && recordOf(b.attemptId).status === 'held' && same(await inB.read(), expected[1]), recordOf(b.attemptId).heldBecause)
    launcher('stop')
    await trials.stop(b.attemptId)
    check('nothing is left of b', same(leftovers(recordOf(b.attemptId)), []), leftovers(recordOf(b.attemptId)))

    writeFileSync(join(c.worktree, 'README.md'), 'edited by the developer\n')
    writeFileSync(join(c.worktree, 'notes.txt'), 'untracked note\n')
    const servers = serversOf(c)
    const { keptBranch } = await trials.stop(c.attemptId)
    check('the edits of c are on its branch', keptBranch !== null && git('show', `${keptBranch}:README.md`) === 'edited by the developer'
      && git('show', `${keptBranch}:notes.txt`) === 'untracked note', git('diff', '--name-status', c.commit, keptBranch ?? c.commit).split('\n'))
    check('nothing else is left of c', same(leftovers(recordOf(c.attemptId)), []) && ownedProcesses(servers, c.worktree).length === 0, leftovers(recordOf(c.attemptId)))

    const command = spawn(process.execPath, [TRIAL_CLI, 'start'], { cwd: repository, stdio: 'ignore' })
    const starting = () => registry.list().find(({ worktree, servers: started }) => worktree !== a.worktree && started.length > 0)
    while (!starting() && command.exitCode === null) await sleep(200)
    await sleep(20_000)
    const run = starting()
    command.kill('SIGKILL')
    await once(command, 'exit')
    check('the build goes on after its manager is killed', run !== undefined && ownedProcesses(run.servers, run.worktree).length > 0)
    const recovered = await timed('recovery', trials.recover())
    check('recovery removes the killed start and leaves a alone', same(recovered.map(({ result }) => result), ['in_use', 'reclaimed']), recovered)
    const crashed = trials.list().at(-1)
    check('nothing is left of the killed start', crashed !== undefined && crashed.keptBranch === null && crashed.runId === run?.runId
      && same(leftovers(crashed), []), crashed && { outcome: crashed.outcome, kept: crashed.keptBranch, left: leftovers(crashed), logs: crashed.logs.length })

    check('a still has its value', same(await inA.read(), expected[0]) && (await trials.use(a.attemptId)).runId === a.runId)
    await timed('stopping a', trials.stop(a.attemptId))
    const fresh = await timed('starting it again', trials.start({ owner: 'synthetic' }))
    const unknownAccount = await refused(workshopCli({ url: fresh.url, owner: OWNER }, inA.password)(['whoami']))
    // Creating an account fails if its name is taken, so this also shows that nothing was carried over.
    check('a reset starts empty', unknownAccount && same(await (await fill(fresh, 'value d')).read(), [OWNER, 'value d', 'value d']))
    await trials.stop(fresh.attemptId)
    const ended = trials.list()
    check('all attempts are closed and nothing is left', ended.every(({ status }) => status === 'closed') && same(ended.flatMap(leftovers), []), ended.flatMap(leftovers))
    check('the checkout is as it was', git('status', '--porcelain') === statusBefore)
    for (const { task, commit, outcome, runId, logs, keptBranch: kept } of ended) console.log(JSON.stringify({ task, commit: commit.slice(0, 9), outcome, runId, logs, kept }))
  }

  try {
    await main()
    console.log(failed === 0 ? 'Proof: pass' : `Proof: FAIL, ${failed} checks`)
    return failed === 0 ? 0 : 1
  } catch (error) {
    console.error(error)
    for (const { attemptId, status } of trials.list()) {
      if (status !== 'closed') await trials.stop(attemptId).catch((left: unknown) => { console.error(left) })
    }
    return 2
  }
}
