// A disposable Git repository and a way to run the real command in it, for the tests and the demo.

import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { abandonTask, startTask } from '../../task/task.ts'
import { INSIDE_AGENT_TASK } from '../run-task.ts'

const CLI = fileURLToPath(new URL('../cli.ts', import.meta.url))
const FAKE_CLIENTS = fileURLToPath(new URL('./bin', import.meta.url))
export const CHECK = ['node', fileURLToPath(new URL('./check-answer.ts', import.meta.url))]

export type Behaviour = 'wrong' | 'same' | 'fix' | 'crash-once' | 'hang'
export type Result = { code: number | null; output: string }

export type Project = {
  /** The main checkout, which the task leaves alone. */
  checkout: string
  /** The worktree of the task "demo". */
  directory: string
  /** The fake client's launches, which stand for model calls. */
  launches: () => string[]
  /** Process IDs of fake clients that were told to hang. */
  hanging: () => number[]
  env: (fake?: { behaviour: Behaviour; usage?: 'none' }) => NodeJS.ProcessEnv
  start: (args: string[], options?: { env?: NodeJS.ProcessEnv; cwd?: string; print?: boolean }) => { child: ChildProcess; result: Promise<Result> }
  handoff: (task: string) => string
  /** Throws the task's worktree, branch and base away and starts the task again under its old name. */
  discardAndRestart: () => void
  remove: () => void
}

export function createProject(): Project {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'inferos-agent-task-')))
  const checkout = join(root, 'project')
  const log = join(root, 'launches')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' })
  git('init', '--quiet', checkout)
  writeFileSync(join(checkout, 'answer.txt'), 'unanswered\n')
  git('-C', checkout, 'add', '.')
  git('-C', checkout, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Fixture')
  const directory = startTask(checkout, 'demo').folder

  // A copy without the marker, so this also works when an agent task runs the tests.
  const { [INSIDE_AGENT_TASK]: _outer, ...ownEnv } = process.env
  const lines = (file: string) => existsSync(file) ? readFileSync(file, 'utf8').trimEnd().split('\n') : []

  return {
    checkout,
    directory,
    launches: () => lines(log),
    hanging: () => lines(`${log}.pid`).map(Number),
    env: (fake) => fake ? {
      ...ownEnv,
      PATH: `${FAKE_CLIENTS}${delimiter}${ownEnv['PATH'] ?? ''}`,
      FAKE_LOG: log,
      FAKE_CLIENT: fake.behaviour,
      FAKE_USAGE: fake.usage ?? 'report',
    } : ownEnv,
    start: (args, options = {}) => {
      const child = spawn(process.execPath, [CLI, ...args], {
        cwd: options.cwd ?? directory, env: options.env ?? ownEnv, stdio: ['ignore', 'pipe', 'pipe'],
      })
      let output = ''
      for (const stream of [child.stdout, child.stderr]) {
        stream.setEncoding('utf8').on('data', (text: string) => {
          output += text
          if (options.print) process.stdout.write(text.replaceAll(/^(?=.)/gm, '  '))
        })
      }
      const result = new Promise<Result>((resolve, reject) => {
        child.on('error', reject)
        child.on('close', (code) => resolve({ code, output }))
      })
      return { child, result }
    },
    handoff: (task) => readFileSync(join(checkout, '.git', 'inferos', 'agent-tasks', task, 'handoff.md'), 'utf8'),
    discardAndRestart: () => {
      abandonTask(checkout, 'demo', { discard: true })
      startTask(checkout, 'demo')
    },
    remove: () => rmSync(root, { recursive: true, force: true, maxRetries: 3 }),
  }
}

export function runArgs(client: 'claude' | 'codex', ...options: string[]): string[] {
  return ['run', '--task', 'demo', '--client', client, '--prompt', 'Put the right answer in answer.txt.', ...options, '--', ...CHECK]
}

export async function waitFor(condition: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 45_000
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}
