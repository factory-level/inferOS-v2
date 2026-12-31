// The shared task: a client writes the draft save from its spec, and the result is judged without it.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ClientName } from '../agent-task/clients.ts'
import { checkoutRoot, git, gitWith } from './checkout.ts'
import { execute } from './execute.ts'
import { clientVersion, PROJECT_ONLY } from './live.ts'
import type { RunRecord } from './records.ts'
import { install, publishable, put, type Workspace } from './workspace.ts'

type Say = (line: string) => void

const IMPLEMENTATION = 'inferOS/domains/drafts/save.ts'
const TASK = 'inferOS/docs/m0/task.md'
export const deliveryFile = (client: ClientName) => `inferOS/docs/m0/deliveries/${client}.patch`

/**
 * Commits the starting point in the clone: the repository with the implementation taken out. The
 * author and dates are fixed, so both clients start from the same commit ID.
 */
function createStart({ root }: Workspace): string {
  put(root, IMPLEMENTATION, readFileSync(join(import.meta.dirname, 'start', 'save.ts.txt'), 'utf8'))
  git(root, 'add', IMPLEMENTATION)
  const tree = git(root, 'write-tree').trimEnd()
  const [name, email, date] = ['m0-proof', 'm0-proof@example.invalid', '2026-01-01T00:00:00Z']
  const identity = {
    GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_COMMITTER_DATE: date,
  }
  const start = gitWith(identity, root, 'commit-tree', tree, '-p', 'HEAD', '-m', 'Take out the draft save for the M0 task').trimEnd()
  git(root, 'checkout', '--quiet', '--detach', '--force', start)
  return start
}

function run(command: readonly string[], cwd: string, say: Say) {
  say(`\n$ ${command.join(' ')}`)
  return execute(command, { cwd, onLine: (line) => say(`  | ${publishable(line)}`) })
}

/** Has one client do the task in its own worktree, within the limits of law 12, and keeps its diff. */
export async function deliver(
  client: ClientName, workspace: Workspace, say: Say, intervention: string,
): Promise<Omit<RunRecord, 'at'>> {
  const { root, commit } = workspace
  requirePipeline(root)
  const version = await clientVersion(client, root)
  const start = createStart(workspace)
  say(`\n${version} starts from ${start.slice(0, 9)}, which is ${commit.slice(0, 9)} without the draft save.`)

  const task = `m0-${client}`
  const created = await run(['node', 'inferOS/tooling/task/task.ts', 'start', task], root, say)
  if (created.code !== 0) throw new Error('could not create the task worktree')
  const folder = `${root}-worktrees/${task}`
  await install(folder)

  const command = [
    'node', 'inferOS/tooling/agent-task/cli.ts', 'run', '--task', task, '--client', client, '--prompt-file', TASK,
    ...PROJECT_ONLY[client].map((flag) => `--client-arg=${flag}`),
    '--', 'node', 'inferOS/tooling/verify/cli.ts', 'full', '--base', start,
  ]
  const { code, seconds } = await run(command, folder, say)
  const status = await run(['node', 'inferOS/tooling/agent-task/cli.ts', 'status', '--task', task], folder, say)
  const attempts = Number(/Attempts: (\d+)/.exec(status.output)?.[1] ?? 0)

  git(folder, 'add', '--all')
  const patch = git(folder, 'diff', '--cached', '--binary', start)
  // Kept also when the run failed, because a person may want to see how far it got.
  if (patch !== '') writeFileSync(join(checkoutRoot(process.cwd()), deliveryFile(client)), patch)
  return {
    key: `deliver:${client}`, issue: 'FAC-507', client: version, commit, command: command.join(' '),
    expected: 'the shared checks fail before the client starts and pass within 3 attempts and 30 minutes',
    observed: `exit ${code ?? 'by signal'} after ${attempts} attempt(s), start commit ${start}`,
    seconds, attempts, intervention,
    // Without an attempt the checks were never red, or something could not run.
    result: code === 0 && attempts > 0 ? 'passed' : code === 1 ? 'failed' : 'unverified',
  }
}

/** Without the shared checks there is nothing to judge a delivery with. */
function requirePipeline(root: string): void {
  if (!existsSync(join(root, 'inferOS/tooling/verify/cli.ts'))) throw new Error('the shared checks (FAC-505) are not in this commit')
}

/** Judges a saved diff in a fresh clone. No client is started, so anyone can repeat it. */
export async function judgeDelivery(
  client: ClientName, workspace: Workspace, say: Say,
): Promise<Omit<RunRecord, 'at'>> {
  const { root, commit } = workspace
  const saved = join(checkoutRoot(process.cwd()), deliveryFile(client))
  if (!existsSync(saved)) throw new Error(`${deliveryFile(client)} does not exist; run "deliver ${client}" first`)
  requirePipeline(root)
  const start = createStart(workspace)
  const contract = ['node', 'inferOS/tooling/deep-interfaces/contract-cli.ts']

  say(`\nBefore: the contract on the starting point ${start.slice(0, 9)}`)
  const before = await run([...contract, 'memory'], root, say)

  say(`\nAfter: the same commit with ${deliveryFile(client)}`)
  git(root, 'apply', '--index', saved)
  const changed = git(root, 'diff', '--cached', '--name-only', start).split('\n').filter(Boolean)
  const outside = changed.filter((path) => path !== IMPLEMENTATION)
  say(`Changed files: ${changed.join(', ')}`)
  const after = []
  for (const command of [
    [...contract, 'memory'], [...contract, 'sqlite'],
    ['node', 'inferOS/tooling/verify/cli.ts', 'full', '--base', start],
  ]) after.push(await run(command, root, say))

  const codes = after.map(({ code }) => code)
  const passed = before.code === 1 && outside.length === 0 && codes.every((code) => code === 0)
  const noVerdict = before.code === 2 || codes.some((code) => code === null || code === 2)
  const observed = `contract before: exit ${before.code}; memory, sqlite, full checks after: exit ${codes.join(', ')}; `
    + (outside.length === 0 ? 'only the implementation changed' : `also changed ${outside.join(', ')}`)
  const result = passed ? 'passed' : noVerdict ? 'unverified' : 'failed'
  say(`\n${result.toUpperCase()}: ${observed}`)
  return {
    key: `verdict:${client}`, issue: 'FAC-507', client: 'none', commit,
    command: `node inferOS/tooling/m0-proof/cli.ts verdict ${client}`,
    expected: 'the contract fails on the starting point; with the diff, it and every shared check pass',
    observed, seconds: [before, ...after].reduce((sum, { seconds }) => sum + seconds, 0),
    attempts: 1, intervention: 'none', result,
  }
}
