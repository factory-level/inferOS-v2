import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/** A mistake or a refusal the person running the command can act on. Nothing was left half done. */
export class LaunchError extends Error {}

/** The nearest folder at or above `path` with a `.git`, which in a linked worktree is a file. */
export function worktreeRoot(path: string): string {
  let folder = realpathSync(path)
  while (!existsSync(join(folder, '.git'))) {
    const parent = dirname(folder)
    if (parent === folder) throw new LaunchError(`${path} is not inside a Git worktree`)
    folder = parent
  }
  return folder
}

/** The same for every path into one worktree, and different for two worktrees with the same folder name. */
export function worktreeIdOf(root: string): string {
  return `${basename(root)}-${createHash('sha256').update(root).digest('hex').slice(0, 8)}`
}

/**
 * The commit a worktree has checked out. `clean` is false when tracked or untracked files differ from it,
 * so the commit alone does not describe what runs. One Git call, so the two always belong together.
 */
export function revisionOf(root: string): { commit: string; clean: boolean } {
  const report = execFileSync(
    'git', ['--no-optional-locks', 'status', '--porcelain=v2', '--branch'], { cwd: root, encoding: 'utf8', stdio: 'pipe', maxBuffer: 2 ** 28 })
  const commit = /^# branch\.oid ([0-9a-f]+)$/m.exec(report)?.[1]
  if (commit === undefined) throw new LaunchError(`${root} has no commit yet`)
  return { commit, clean: !/^[^#]/m.test(report) }
}

export const lockfileHash = (root: string): string =>
  createHash('sha256').update(readFileSync(join(root, 'pnpm-lock.yaml'))).digest('hex')
