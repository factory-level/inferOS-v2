#!/usr/bin/env node

// Shows law 4 working, one acceptance criterion at a time, in a throwaway repository:
//   node inferOS/tooling/task/demo.ts dirty | abandon | diff
// Output after a `$` line is real. Exits 1 if any step does not do what it should.

import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const SCRIPT = join(import.meta.dirname, 'task.ts')
const sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'inferos-task-demo-')))
const repo = join(sandbox, 'repo')
const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Demo', GIT_AUTHOR_EMAIL: 'demo@example.com',
  GIT_COMMITTER_NAME: 'Demo', GIT_COMMITTER_EMAIL: 'demo@example.com',
}

const folderOf = (name: string): string => join(sandbox, 'repo-worktrees', name)
const write = (cwd: string, path: string, text: string): void => writeFileSync(join(cwd, path), text)
const say = (text: string): void => console.log(`\n# ${text}`)

/** Runs a command, prints it with its output, and checks its exit code. */
function show(cwd: string, expected: number, command: string, ...args: string[]): string {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd, env, encoding: 'utf8' })
  const output = `${stdout}${stderr}`.replaceAll(sandbox, '..').trimEnd()
  const label = [command === process.execPath ? 'node' : command, ...args].join(' ').replace(SCRIPT, 'task.ts')
  console.log(`$ ${label}${output && `\n${output}`}\n[exit ${status}]`)
  check(`exit code is ${expected}`, status === expected)
  return output
}

const task = (expected: number, ...args: string[]): string =>
  show(repo, expected, process.execPath, SCRIPT, ...args)

/** Runs a git command the demo needs but does not show. */
function git(cwd: string, ...args: string[]): string {
  const { status, stdout, stderr } = spawnSync('git', args, { cwd, env, encoding: 'utf8' })
  if (status !== 0) throw new Error(`git ${args.join(' ')}: ${stderr}`)
  return stdout
}

function check(what: string, holds: boolean): void {
  console.log(`${holds ? 'ok' : 'WRONG'}: ${what}`)
  if (!holds) process.exitCode = 1
}

const stateOf = (cwd: string): string =>
  git(cwd, 'rev-parse', 'HEAD') + git(cwd, 'status', '--porcelain') + git(cwd, 'diff', 'HEAD')

const demos: Record<string, () => void> = {
  dirty() {
    say('My own work: one staged, one unstaged and one untracked file')
    write(repo, 'staged.txt', 'my staged edit\n')
    git(repo, 'add', 'staged.txt')
    write(repo, 'unstaged.txt', 'my unstaged edit\n')
    write(repo, 'untracked.txt', 'my new file\n')
    const before = stateOf(repo)
    say('Known-bad case: starting from this checkout is refused')
    task(1, 'start', 'one')
    say('Good case: the offered command starts a clean worktree without my work')
    task(0, 'start', 'one', '--leave-dirty')
    check('the new worktree is clean', git(folderOf('one'), 'status', '--porcelain') === '')
    show(repo, 0, 'git', 'status', '--short')
    check('my work is unchanged', stateOf(repo) === before)
  },

  abandon() {
    say('Good case: two tasks run side by side, and one is thrown away')
    task(0, 'start', 'one')
    task(0, 'start', 'two')
    write(folderOf('one'), 'unstaged.txt', 'edited by task one\n')
    write(folderOf('two'), 'unstaged.txt', 'edited by task two\n')
    const before = [stateOf(repo), stateOf(folderOf('two'))]
    task(0, 'abandon', 'one', '--discard')
    show(repo, 0, 'git', 'worktree', 'list')
    check('the original checkout and task two are unchanged',
      stateOf(repo) === before[0] && stateOf(folderOf('two')) === before[1])
    say('Known-bad case: a task cannot be removed from a checkout that is not its own')
    task(0, 'abandon', 'two')
    git(repo, 'checkout', '-q', 'two')
    task(1, 'abandon', 'two', '--discard')
    check('the branch is still there', git(repo, 'branch', '--list', 'two') !== '')
  },

  diff() {
    task(0, 'start', 'one')
    say('The agent commits one edit, leaves one uncommitted and adds a file. Meanwhile main moves on.')
    write(folderOf('one'), 'staged.txt', 'committed by the agent\n')
    git(folderOf('one'), 'commit', '-qam', 'checkpoint')
    write(folderOf('one'), 'unstaged.txt', 'not committed yet\n')
    write(folderOf('one'), 'agent-file.txt', 'new\n')
    write(repo, 'someone-else.txt', 'not the agent\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-qm', 'later work on main')
    say('Known-bad case: comparing with main misses the new file and blames the agent for later work')
    const naive = show(folderOf('one'), 0, 'git', 'diff', '--stat', 'main')
    check('it is wrong', naive.includes('someone-else.txt') && !naive.includes('agent-file.txt'))
    say("Good case: compared with the recorded base, only the agent's three files appear")
    const changes = task(0, 'diff', 'one', '--stat')
    check('it is right', changes.includes('3 files changed') && changes.includes('agent-file.txt')
      && !changes.includes('someone-else.txt'))
  },
}

const demo = demos[process.argv[2] ?? '']
try {
  if (!demo) throw new Error(`Choose one of: ${Object.keys(demos).join(', ')}`)
  mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  write(repo, 'staged.txt', 'original\n')
  write(repo, 'unstaged.txt', 'original\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', 'base')
  demo()
} catch (error) {
  console.error('Could not run.', error instanceof Error ? error.message : error)
  process.exitCode = 2
} finally {
  rmSync(sandbox, { recursive: true, force: true })
}
