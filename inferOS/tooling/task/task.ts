#!/usr/bin/env node

// Gives each agent task its own Git worktree and branch, and remembers the commit it started from.
// See inferOS/docs/agent-worktrees.md.
// Exits 0 if done, 1 if refused with nothing changed, 2 if it could not run.

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { parseArgs } from 'node:util'

const COMMAND = 'node inferOS/tooling/task/task.ts'
const USAGE = `Usage:
  ${COMMAND} start <task> [--base <commit>] [--leave-dirty]
  ${COMMAND} diff <task> [--stat]
  ${COMMAND} abandon <task> [--discard]`

/** The request is understood but unsafe, so nothing was changed. */
export class Refused extends Error {}

/** Uncommitted paths. One path can be both staged and unstaged. */
export interface DirtyFiles {
  staged: string[]
  unstaged: string[]
  untracked: string[]
}

export interface Task {
  /** Also the name of the task's branch. */
  name: string
  /** The commit the task started from. */
  base: string
  folder: string
}

interface Worktree {
  path: string
  /** Full ref name, or undefined when HEAD is detached. */
  branch: string | undefined
}

// Git sets these inside hooks, where they would point every command below at the wrong checkout.
const HOOK_VARIABLES = [
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY',
]

function gitEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const name of HOOK_VARIABLES) delete env[name]
  return { ...env, ...extra }
}

function git(cwd: string, args: string[], extraEnv?: Record<string, string>): string {
  // Without optional locks, `status` cannot rewrite the index of a checkout we only look at.
  return execFileSync('git', ['--no-optional-locks', '-C', cwd, ...args], {
    encoding: 'utf8',
    env: gitEnv(extraEnv),
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).replace(/\n$/, '')
}

function commitOf(cwd: string, ref: string): string | undefined {
  try {
    return git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
  } catch {
    return undefined
  }
}

const repositoryRoot = (cwd: string): string => git(cwd, ['rev-parse', '--show-toplevel'])
const branchRef = (name: string): string => `refs/heads/${name}`
// A ref, not a file: it is local, every worktree sees it, and Git keeps the commit alive.
const baseRef = (name: string): string => `refs/inferos/base/${name}`

/** Every checkout of the repository, main one first. */
function listWorktrees(cwd: string): Worktree[] {
  return git(cwd, ['worktree', 'list', '--porcelain', '-z'])
    .split('\0\0')
    .filter(Boolean)
    .map((record) => {
      const fields = record.split('\0')
      const field = (key: string) =>
        fields.find((entry) => entry.startsWith(`${key} `))?.slice(key.length + 1)
      return { path: field('worktree') ?? '', branch: field('branch') }
    })
}

function taskFolder(cwd: string, name: string): string {
  const mainCheckout = listWorktrees(cwd)[0]
  if (!mainCheckout) throw new Error('git listed no worktrees')
  return join(dirname(mainCheckout.path), `${basename(mainCheckout.path)}-worktrees`, name)
}

/** Lists the uncommitted work in the checkout at `cwd`. */
export function findDirtyFiles(cwd: string): DirtyFiles {
  const dirty: DirtyFiles = { staged: [], unstaged: [], untracked: [] }
  const entries = git(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all']).split('\0').values()
  for (const entry of entries) {
    if (!entry) continue
    const [index, worktree, path] = [entry.charAt(0), entry.charAt(1), entry.slice(3)]
    // A rename or copy is followed by the old path, which needs no line of its own.
    if (/[RC]/.test(index + worktree)) entries.next()
    if (index === '?') {
      dirty.untracked.push(path)
      continue
    }
    if (index !== ' ') dirty.staged.push(path)
    if (worktree !== ' ') dirty.unstaged.push(path)
  }
  return dirty
}

const isDirty = (dirty: DirtyFiles): boolean =>
  dirty.staged.length + dirty.unstaged.length + dirty.untracked.length > 0

function describeDirtyFiles(dirty: DirtyFiles): string {
  const LIMIT = 20
  return (['staged', 'unstaged', 'untracked'] as const)
    .filter((kind) => dirty[kind].length > 0)
    .map((kind) => {
      const paths = dirty[kind]
      const lines = paths.slice(0, LIMIT).map((path) => `    ${path}`)
      if (paths.length > LIMIT) lines.push(`    and ${paths.length - LIMIT} more`)
      return [`  ${kind}:`, ...lines].join('\n')
    })
    .join('\n')
}

/**
 * Creates the task's branch and worktree from `base`. The checkout at `cwd` is only read. If it has
 * uncommitted work, this refuses unless `leaveDirty` says the task may start without that work.
 */
export function startTask(
  cwd: string, name: string, options: { base?: string | undefined; leaveDirty?: boolean } = {},
): Task {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)) {
    throw new Refused(`"${name}" is not a task name. Use up to 63 lowercase letters, digits and dashes.`)
  }
  const root = repositoryRoot(cwd)
  const requested = options.base ?? 'HEAD'
  const base = requested.startsWith('-') ? undefined : commitOf(root, requested)
  if (!base) throw new Refused(`"${requested}" is not a commit in this repository.`)

  const dirty = findDirtyFiles(root)
  if (isDirty(dirty) && !options.leaveDirty) {
    throw new Refused([
      'This checkout has uncommitted work, which the task would not see:',
      describeDirtyFiles(dirty),
      'Commit it first, or leave it here untouched and start a clean worktree without it:',
      `  ${COMMAND} start ${name} --base ${base} --leave-dirty`,
    ].join('\n'))
  }

  const folder = taskFolder(root, name)
  // The empty old value makes Git create the ref only if it is new, so of two sessions starting the
  // same name at once, one wins.
  try {
    git(root, ['update-ref', baseRef(name), base, ''])
  } catch (error) {
    if (commitOf(root, baseRef(name))) throw new Refused(`Task "${name}" already exists.`)
    throw error
  }
  let creating = false
  try {
    if (commitOf(root, branchRef(name))) throw new Refused(`Branch "${name}" already exists.`)
    if (existsSync(folder)) throw new Refused(`${folder} already exists.`)
    creating = true
    mkdirSync(dirname(folder), { recursive: true })
    git(root, ['worktree', 'add', '-b', name, folder, base])
  } catch (error) {
    // Git can create the branch and then fail to create the folder.
    if (creating && commitOf(root, branchRef(name)) && !existsSync(folder)) {
      git(root, ['update-ref', '-d', branchRef(name), base])
    }
    git(root, ['update-ref', '-d', baseRef(name), base])
    throw error
  }
  return { name, base, folder }
}

function findTask(cwd: string, name: string): Task & { worktree: Worktree | undefined } {
  const base = commitOf(cwd, baseRef(name))
  if (!base) throw new Refused(`There is no task "${name}".`)
  const folder = taskFolder(cwd, name)
  const worktrees = listWorktrees(cwd)
  const worktree = worktrees.find(({ path }) => path === folder)
    ?? worktrees.find(({ branch }) => branch === branchRef(name))
  return { name, base, folder, worktree }
}

/** Stores every file that is not ignored as a Git tree, without touching the checkout or its index. */
function snapshot(worktree: string): string {
  const scratch = mkdtempSync(join(tmpdir(), 'inferos-task-'))
  try {
    const index = join(scratch, 'index')
    copyFileSync(git(worktree, ['rev-parse', '--path-format=absolute', '--git-path', 'index']), index)
    git(worktree, ['add', '--all'], { GIT_INDEX_FILE: index })
    return git(worktree, ['write-tree'], { GIT_INDEX_FILE: index })
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/** What to compare to see a task's work, committed or not. */
export interface TaskChanges {
  base: string
  /** A Git tree or commit holding the task's current files. */
  current: string
  /** True if the task merged or rebased, so the comparison also shows work from elsewhere. */
  includesOtherWork: boolean
}

/** Finds the task's changes since its base. Works after `abandonTask` too, from the kept branch. */
export function findTaskChanges(cwd: string, name: string): TaskChanges {
  const { base, worktree } = findTask(cwd, name)
  const folder = worktree && existsSync(worktree.path) ? worktree.path : undefined
  const head = commitOf(folder ?? cwd, folder ? 'HEAD' : branchRef(name))
  if (!head) throw new Refused(`Task "${name}" has no worktree or branch left.`)
  const merges = git(cwd, ['rev-list', '--merges', '--count', `${base}..${head}`])
  return {
    base,
    current: folder ? snapshot(folder) : head,
    includesOtherWork: merges !== '0' || git(cwd, ['merge-base', base, head]) !== base,
  }
}

/**
 * Removes the task's worktree and nothing else. Unfinished work is first committed to the task's
 * branch, which stays. With `discard`, the work, the branch and the recorded base all go.
 * Returns the branch's last commit.
 */
export function abandonTask(
  cwd: string, name: string, options: { discard?: boolean } = {},
): string | undefined {
  const root = repositoryRoot(cwd)
  const { base, folder, worktree } = findTask(root, name)
  if (worktree) {
    if (worktree.path !== folder) {
      throw new Refused(`Task "${name}" is checked out at ${worktree.path}, not in its own folder. Remove it by hand.`)
    }
    if (root === folder) throw new Refused('Run this from another checkout, not from the task itself.')
    if (existsSync(folder)) {
      if (worktree.branch !== branchRef(name)) {
        throw new Refused(`${folder} is not on branch "${name}". Switch it back, or finish its rebase, first.`)
      }
      if (!options.discard) saveUnfinishedWork(folder, name)
    }
    git(root, ['worktree', 'remove', '--force', folder])
  }
  const last = commitOf(root, branchRef(name))
  if (options.discard) {
    if (last) git(root, ['branch', '-D', name])
    git(root, ['update-ref', '-d', baseRef(name), base])
  }
  return last
}

// Builds the commit directly, so neither a commit hook nor a half-staged index can get in the way.
function saveUnfinishedWork(folder: string, name: string): void {
  const head = git(folder, ['rev-parse', 'HEAD'])
  const tree = snapshot(folder)
  if (tree === git(folder, ['rev-parse', 'HEAD^{tree}'])) return
  const commit = git(folder, ['commit-tree', tree, '-p', head, '-m', `Save unfinished work on ${name}`])
  git(folder, ['update-ref', branchRef(name), commit, head])
}

function main(): void {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      base: { type: 'string' },
      'leave-dirty': { type: 'boolean' },
      stat: { type: 'boolean' },
      discard: { type: 'boolean' },
    },
  })
  const [command, name, ...rest] = positionals
  const allowed: Record<string, string[]> = {
    start: ['base', 'leave-dirty'], diff: ['stat'], abandon: ['discard'],
  }
  const flags = allowed[command ?? '']
  if (!flags || !name || rest.length > 0 || Object.keys(values).some((flag) => !flags.includes(flag))) {
    throw new Error(USAGE)
  }
  const cwd = process.cwd()

  if (command === 'start') {
    const task = startTask(cwd, name, { base: values.base, leaveDirty: values['leave-dirty'] ?? false })
    console.log(`Task:   ${task.name}\nBranch: ${task.name}\nBase:   ${task.base}\nFolder: ${task.folder}`)
  } else if (command === 'diff') {
    const { base, current, includesOtherWork } = findTaskChanges(cwd, name)
    if (includesOtherWork) {
      console.error('Note: this task merged or rebased, so the diff also shows work from elsewhere.')
    }
    // Git writes straight to our output, so a patch with binary files survives a redirect.
    execFileSync(
      'git', ['-C', cwd, 'diff', '--no-ext-diff', values.stat ? '--stat' : '--binary', base, current, '--'],
      { env: gitEnv(), stdio: 'inherit' })
  } else {
    const last = abandonTask(cwd, name, { discard: values.discard ?? false })
    console.log(values.discard
      ? `Discarded task ${name}.${last ? ` Its last commit was ${last}.` : ''}`
      : `Removed the worktree of ${name}. Its work is on branch ${name}${last ? ` at ${last}` : ''}.`)
  }
}

if (import.meta.main) {
  try {
    main()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(error instanceof Refused ? `Refused. ${message}` : `Could not run. ${message}`)
    process.exitCode = error instanceof Refused ? 1 : 2
  }
}
