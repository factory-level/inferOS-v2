import { execFileSync, spawnSync } from 'node:child_process'
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CannotRun } from './errors.ts'

export type Worktree = { root: string; gitDirectory: string; head: string; clean: boolean }

export function readWorktree(cwd: string): Worktree {
  try {
    return {
      root: git(cwd, ['rev-parse', '--show-toplevel']),
      gitDirectory: git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']),
      head: git(cwd, ['rev-parse', 'HEAD']),
      clean: git(cwd, ['status', '--porcelain']) === '',
    }
  } catch (error) {
    throw new CannotRun('Run this inside a Git worktree that has a commit.', { cause: error })
  }
}

const MAX_PATCH_BYTES = 5_000_000

/**
 * Writes everything that changed since `base` to `patchFile`, new files included, and returns the
 * summary. A patch that is too large is left out, because half a patch cannot be applied. Works on a
 * copy of the index and a temporary object store, so the worktree and repository stay as they were.
 */
export function captureDiff(root: string, base: string, patchFile: string): { summary: string; patchSaved: boolean } {
  const temporary = mkdtempSync(join(tmpdir(), 'inferos-diff-'))
  try {
    const index = join(temporary, 'index')
    const objects = join(temporary, 'objects')
    mkdirSync(objects)
    const realIndex = git(root, ['rev-parse', '--path-format=absolute', '--git-path', 'index'])
    if (existsSync(realIndex)) copyFileSync(realIndex, index)
    const env = {
      ...process.env,
      GIT_INDEX_FILE: index,
      GIT_OBJECT_DIRECTORY: objects,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: git(root, ['rev-parse', '--path-format=absolute', '--git-path', 'objects']),
    }
    git(root, ['add', '--all'], env)
    const diff = ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color']
    const summary = git(root, [...diff, '--stat', base], env)

    const file = openSync(patchFile, 'w', 0o600)
    try {
      const { status } = spawnSync('git', [...diff, '--binary', base], { cwd: root, env, stdio: ['ignore', file, 'ignore'] })
      if (status !== 0) throw new Error('git diff failed')
    } finally {
      closeSync(file)
    }
    const patchSaved = statSync(patchFile).size <= MAX_PATCH_BYTES
    if (!patchSaved) rmSync(patchFile)
    return { summary, patchSaved }
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
}

function git(cwd: string, args: string[], env: NodeJS.ProcessEnv = process.env): string {
  return execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64_000_000 }).trim()
}
