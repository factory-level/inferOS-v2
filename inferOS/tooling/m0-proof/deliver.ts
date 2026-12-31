// The shared task: a client writes the draft save from its spec, and the result is judged without it.

import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ClientName } from '../agent-task/clients.ts'
import { readClientVersion } from '../agent-task/run-task.ts'
import { installPackages } from '../verify/clone.ts'
import { git, repositoryRoot } from '../verify/repository.ts'
import { clientArgs, otherCheckouts } from './client-args.ts'
import { execute, type Outcome } from './execute.ts'
import type { RunRecord } from './records.ts'
import { createStart, findOriginals, hasCommit, IMPLEMENTATION } from './start.ts'
import { publishable, type Workspace } from './workspace.ts'

type Say = (line: string) => void

const TASK = 'inferOS/docs/m0/task.md'
const PIPELINE = ['node', 'inferOS/tooling/verify/cli.ts', 'full', '--base']
export const deliveryFile = (client: ClientName) => `inferOS/docs/m0/deliveries/${client}.patch`

function run(command: readonly string[], cwd: string, say: Say, shown = command.join(' ')): Promise<Outcome> {
  say(`$ ${shown}`)
  return execute(command, { cwd, onLine: (line) => { if (!/^\s*note: /.test(line)) say(`  | ${publishable(line)}`) } })
}

/** Says every half minute how much the client has changed, because it prints nothing until it is done. */
function reportProgress(folder: string, start: string, say: Say): () => void {
  const started = performance.now()
  const timer = setInterval(() => {
    const seconds = Math.round((performance.now() - started) / 1000)
    const changed = git(folder, 'diff', '--shortstat', start).trim() || 'nothing changed yet'
    say(`  ${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, '0')}s  ${changed}`)
  }, 30_000)
  return () => clearInterval(timer)
}

/** Has one client do the task in its own repository, within the limits of law 12, and keeps its diff. */
export async function deliver(
  client: ClientName, workspace: Workspace, say: Say, intervention: string,
): Promise<Omit<RunRecord, 'at'>> {
  const { scratch, commit } = workspace
  const version = `${client} ${/\d+\.\d+\.\d+/.exec(await readClientVersion(client, scratch, new AbortController().signal))?.[0] ?? ''}`
  const own = join(scratch, client)
  const start = createStart(workspace, own)
  say(`\n${version} gets its own repository, with the draft save taken out. Start: ${start.slice(0, 9)}`)
  const originals = findOriginals(own)
  say(`  refs: ${originals.refs.join(', ')}`)
  say(`  commits that touch ${IMPLEMENTATION}: ${originals.commits}`)
  say(`  earlier versions of it: ${originals.found} of ${originals.versions} are in this repository`)
  if (originals.found > 0 || originals.commits !== 1 || hasCommit(own, commit)) throw new Error('the original can be found in the client\'s repository')

  const task = `m0-${client}`
  const created = await run(['node', 'inferOS/tooling/task/task.ts', 'start', task], own, say)
  if (created.code !== 0) throw new Error('could not create the task worktree')
  const folder = `${own}-worktrees/${task}`
  await installPackages(folder)

  const runner = ['node', 'inferOS/tooling/agent-task/cli.ts', 'run', '--task', task, '--client', client, '--prompt-file', TASK]
  const check = ['--', ...PIPELINE, start]
  const flags = clientArgs(client, [own, folder], [...otherCheckouts(), join(scratch, 'clone')]).map((flag) => `--client-arg=${flag}`)
  const shown = [...runner, ...check].join(' ')
  const stopProgress = reportProgress(folder, start, say)
  const { code, seconds } = await run([...runner, ...flags, ...check], folder, say, shown).finally(stopProgress)
  const status = await run(['node', 'inferOS/tooling/agent-task/cli.ts', 'status', '--task', task], folder, say)
  const attempts = Number(/Attempts: (\d+)/.exec(status.output)?.[1] ?? 0)

  git(folder, 'add', '--all')
  const patch = git(folder, 'diff', '--cached', '--binary', start)
  // Kept also when the run failed, because a person may want to see how far it got.
  if (patch !== '') writeFileSync(join(repositoryRoot(process.cwd()), deliveryFile(client)), `${patch}\n`)
  const result = code === 0 && attempts > 0 ? 'passed' : code === 1 ? 'failed' : 'unverified'
  say(`${result.toUpperCase()}: exit ${code ?? 'by signal'} after ${attempts} attempt(s) and ${Math.round(seconds)} s`)
  return {
    key: `deliver:${client}`, issue: 'FAC-507', client: version, commit, command: shown,
    expected: 'the shared checks fail before the client starts and pass within 3 attempts and 30 minutes',
    observed: `exit ${code ?? 'by signal'} after ${attempts} attempt(s), start commit ${start}, `
      + `${originals.found} of ${originals.versions} earlier versions within reach in Git`,
    // Without an attempt the checks were never red, or something could not run.
    seconds, attempts, intervention, result,
  }
}

/** Judges a saved diff in a fresh repository. No client is started, so anyone can repeat it. */
export async function judgeDelivery(client: ClientName, workspace: Workspace, say: Say): Promise<Omit<RunRecord, 'at'>> {
  const saved = join(repositoryRoot(process.cwd()), deliveryFile(client))
  if (!existsSync(saved)) throw new Error(`${deliveryFile(client)} does not exist; run "deliver ${client}" first`)
  const fresh = join(workspace.scratch, 'verdict')
  const start = createStart(workspace, fresh)
  await installPackages(fresh)
  const contract = ['node', 'inferOS/tooling/deep-interfaces/contract-cli.ts']

  say(`\nBefore: the contract on the starting point ${start.slice(0, 9)}`)
  const before = await run([...contract, 'memory'], fresh, say)
  say(`\nAfter: the same commit with ${deliveryFile(client)}`)
  git(fresh, 'apply', '--index', saved)
  const changed = git(fresh, 'diff', '--cached', '--name-only', start).split('\n').filter(Boolean)
  say(`Changed files: ${changed.join(', ')}`)
  const after = [
    await run([...contract, 'memory'], fresh, say), await run([...contract, 'sqlite'], fresh, say),
    await run([...PIPELINE, start], fresh, say),
  ]

  const outside = changed.filter((path) => path !== IMPLEMENTATION)
  const codes = after.map(({ code }) => code)
  const passed = before.code === 1 && outside.length === 0 && codes.every((code) => code === 0)
  const noVerdict = before.code === 2 || codes.some((code) => code === null || code === 2)
  const observed = `contract before: exit ${before.code}; memory, sqlite, full checks after: exit ${codes.join(', ')}; `
    + (outside.length === 0 ? 'only the implementation changed' : `also changed ${outside.join(', ')}`)
  const result = passed ? 'passed' : noVerdict ? 'unverified' : 'failed'
  say(`\n${result.toUpperCase()}: ${observed}`)
  return {
    key: `verdict:${client}`, issue: 'FAC-507', client: 'none', commit: workspace.commit,
    command: `node inferOS/tooling/m0-proof/cli.ts verdict ${client}`,
    expected: 'the contract fails on the starting point; with the diff, it and every shared check pass',
    observed, seconds: [before, ...after].reduce((sum, { seconds }) => sum + seconds, 0),
    attempts: 1, intervention: 'none', result,
  }
}
