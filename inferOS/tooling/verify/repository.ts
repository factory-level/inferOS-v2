import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { commitOf, git as runGit } from '../git.ts'

/** Runs Git in a checkout we only read. */
export const git = (cwd: string, ...args: string[]): string => runGit(cwd, args)

const splitPaths = (list: string) => list.split('\0').filter(Boolean)

export const repositoryRoot = (cwd: string): string => git(cwd, 'rev-parse', '--show-toplevel')

/**
 * The commit to measure changes from: `requested`, or the base that inferOS/tooling/task recorded for
 * this branch, or where the branch left origin/main.
 */
export function resolveBase(root: string, requested?: string): string {
  if (requested !== undefined) {
    const commit = requested.startsWith('-') ? undefined : commitOf(root, requested)
    if (commit === undefined) throw new Error(`the base "${requested}" is not a commit here`)
    return git(root, 'merge-base', commit, 'HEAD')
  }
  const branch = git(root, 'branch', '--show-current')
  const recorded = branch === '' ? undefined : commitOf(root, `refs/inferos/base/${branch}`)
  if (recorded !== undefined) return recorded
  if (commitOf(root, 'origin/main') === undefined) throw new Error('there is no origin/main; pass --base <commit>')
  return git(root, 'merge-base', 'origin/main', 'HEAD')
}

const untrackedFiles = (root: string) =>
  splitPaths(git(root, 'ls-files', '--others', '--exclude-standard', '-z'))

const isRegularFile = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false

/** Files that differ from `base` and still exist, committed or not. */
export function changedFiles(root: string, base: string): string[] {
  const tracked = splitPaths(git(root, 'diff', '--name-only', '--no-renames', '--diff-filter=d', '-z', base, '--'))
  return [...new Set([...tracked, ...untrackedFiles(root)])].filter((path) => isRegularFile(join(root, path)))
}

/** Changes whenever anything Git can see in the checkout changes. */
export function fingerprint(root: string): string {
  const hash = createHash('sha256')
  hash.update(git(root, 'rev-parse', 'HEAD'))
  hash.update(git(root, 'diff', '--binary', '--no-ext-diff', 'HEAD', '--'))
  for (const path of untrackedFiles(root)) {
    hash.update(`\0${path}\0`)
    if (isRegularFile(join(root, path))) hash.update(readFileSync(join(root, path)))
  }
  return hash.digest('hex')
}
