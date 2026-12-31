import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stageEnvironment } from './process.ts'

/** Runs Git without letting it refresh the index of a checkout we only read. */
export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['--no-optional-locks', '-C', cwd, ...args], {
    encoding: 'utf8', env: stageEnvironment(), maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  })
}

const splitPaths = (list: string) => list.split('\0').filter(Boolean)

export const repositoryRoot = (cwd: string): string => git(cwd, 'rev-parse', '--show-toplevel').trimEnd()

function commitOf(root: string, ref: string): string | undefined {
  try {
    return git(root, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`).trimEnd()
  } catch {
    return undefined
  }
}

/**
 * The commit to measure changes from: `requested`, or the base that inferOS/tooling/task recorded for
 * this branch, or where the branch left origin/main.
 */
export function resolveBase(root: string, requested?: string): string {
  if (requested !== undefined) {
    const commit = requested.startsWith('-') ? undefined : commitOf(root, requested)
    if (commit === undefined) throw new Error(`the base "${requested}" is not a commit here`)
    return git(root, 'merge-base', commit, 'HEAD').trimEnd()
  }
  const branch = git(root, 'branch', '--show-current').trimEnd()
  const recorded = branch === '' ? undefined : commitOf(root, `refs/inferos/base/${branch}`)
  if (recorded !== undefined) return recorded
  if (commitOf(root, 'origin/main') === undefined) throw new Error('there is no origin/main; pass --base <commit>')
  return git(root, 'merge-base', 'origin/main', 'HEAD').trimEnd()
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
