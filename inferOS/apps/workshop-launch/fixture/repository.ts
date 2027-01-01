import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { text } from 'node:stream/consumers'

const CLI = join(import.meta.dirname, '../cli.ts')

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
}

export type Behaviour =
  | 'works' | 'build-fails' | 'wrong-app' | 'never-listens' | 'ignores-sigterm' | 'changes-lockfile'
  | 'loses-port-once' | 'loses-port' | 'leaves-scratch' | 'leaves-scratch-then-fails'

export type Answer = { code: number; out: string; err: string }

/** A throwaway repository with its own launcher state. Each worktree is at its own commit. */
export function createFixture() {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'workshop-launch-')))
  const main = join(folder, 'main')
  const env = { ...process.env, INFEROS_WORKSHOP_STATE: join(folder, 'state'), NODE_NO_WARNINGS: '1' }
  const commands: ChildProcess[] = []
  const worktrees: string[] = []

  /** Writes the files and commits them, so that every call makes a new revision. */
  const commitFiles = (worktree: string, files: Record<string, string>) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(worktree, path)), { recursive: true })
      writeFileSync(join(worktree, path), content)
    }
    execFileSync('git', ['add', '--', ...Object.keys(files)], { cwd: worktree })
    execFileSync('git', ['commit', '--quiet', '--allow-empty', '--message', 'Fixture'], { cwd: worktree, env: { ...process.env, ...IDENTITY } })
  }
  const setBehaviour = (worktree: string, behaviour: Behaviour) => commitFiles(worktree, { 'scripts/behaviour.txt': `${behaviour}\n` })

  mkdirSync(main)
  execFileSync('git', ['init', '--quiet'], { cwd: main })
  commitFiles(main, {
    'scripts/run-local.ts': readFileSync(join(import.meta.dirname, 'run-local.ts'), 'utf8'),
    'package.json': '{"type":"module"}\n', 'pnpm-lock.yaml': 'fixture\n', '.gitignore': 'node_modules/\n',
  })

  return {
    folder,
    setBehaviour,
    commitFiles,

    addWorktree(behaviour: Behaviour = 'works'): string {
      const name = `tree-${worktrees.length + 1}`
      const path = join(folder, name)
      execFileSync('git', ['worktree', 'add', '--quiet', '-b', name, path], { cwd: main })
      mkdirSync(join(path, 'node_modules'))
      commitFiles(path, { 'name.txt': name })
      setBehaviour(path, behaviour)
      worktrees.push(path)
      return path
    },

    /** Runs the real command from inside `worktree`, and gives the process too so a test can interrupt it. */
    begin(worktree: string, ...args: string[]) {
      const child = spawn(process.execPath, [CLI, ...args], { cwd: worktree, env, stdio: ['ignore', 'pipe', 'pipe'] })
      commands.push(child)
      const done = Promise.all([text(child.stdout), text(child.stderr), once(child, 'close')])
        .then(([out, err]): Answer => ({ code: child.exitCode ?? -1, out, err }))
      return { child, done }
    },

    async dispose(): Promise<void> {
      for (const child of commands) if (child.exitCode === null) child.kill()
      await Promise.all(worktrees.map((worktree) => this.begin(worktree, 'stop').done))
      rmSync(folder, { recursive: true, force: true })
    },
  }
}
