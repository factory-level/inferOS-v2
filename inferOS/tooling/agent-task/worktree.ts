import { execFileSync, spawnSync } from 'node:child_process'
import { closeSync, openSync, rmSync, statSync } from 'node:fs'
import { findTaskChanges, Refused } from '../task/task.ts'
import { CannotRun } from './errors.ts'

export function findGitDirectory(cwd: string): string {
  try {
    return git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  } catch (error) {
    throw new CannotRun('Run this inside a Git worktree.', { cause: error })
  }
}

/** The worktree of `task` that `cwd` is in, and the commit the task started from. */
export function findTaskWorktree(cwd: string, task: string): { root: string; base: string } {
  try {
    const { base } = findTaskChanges(cwd, task)
    if (git(cwd, ['branch', '--show-current']) !== task) {
      throw new CannotRun(`Run this in the worktree of task "${task}".`)
    }
    return { root: git(cwd, ['rev-parse', '--show-toplevel']), base }
  } catch (error) {
    if (!(error instanceof Refused)) throw error
    throw new CannotRun(`${error.message} Create it first: node inferOS/tooling/task/task.ts start ${task}`, { cause: error })
  }
}

const MAX_PATCH_BYTES = 5_000_000

export type SavedChange = { summary: string; patchSaved: boolean; includesOtherWork: boolean }

/**
 * Writes the task's changes to `patchFile` and returns a summary. Works without the worktree if its
 * branch is left. A patch that is too large is removed, because half a patch cannot be applied.
 */
export function saveChange(gitDirectory: string, task: string, patchFile: string): SavedChange {
  const { base, current, includesOtherWork } = findTaskChanges(gitDirectory, task)
  const diff = ['diff', '--no-ext-diff', '--no-textconv', '--no-color']
  const summary = git(gitDirectory, [...diff, '--stat', base, current, '--'])
  const file = openSync(patchFile, 'w', 0o600)
  try {
    const { status } = spawnSync('git', [...diff, '--binary', base, current, '--'], { cwd: gitDirectory, stdio: ['ignore', file, 'ignore'] })
    if (status !== 0) throw new Error('git diff failed')
  } finally {
    closeSync(file)
  }
  const patchSaved = statSync(patchFile).size <= MAX_PATCH_BYTES
  if (!patchSaved) rmSync(patchFile)
  return { summary, patchSaved, includesOtherWork }
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64_000_000 }).trim()
}
