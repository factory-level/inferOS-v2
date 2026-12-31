import { globSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { commitOf, git as runGit } from '../git.ts'
import { putFile } from '../shared/files.ts'
import { git, repositoryRoot } from '../verify/repository.ts'
import type { Workspace } from './workspace.ts'

export const IMPLEMENTATION = 'inferOS/domains/drafts/save.ts'
const pin = z.object({ commit: z.string() })

const IDENTITY = Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap((who) => [
  [`GIT_${who}_NAME`, 'm0-proof'], [`GIT_${who}_EMAIL`, 'm0-proof@example.invalid'], [`GIT_${who}_DATE`, '2026-01-01T00:00:00Z'],
]))

/**
 * Creates a repository of its own in `folder`, where the draft save was never written: upstream's
 * history, then one commit with everything else. Both clients get the same commit ID.
 */
export function createStart({ root, restore }: Workspace, folder: string): string {
  const { commit: upstream } = pin.parse(JSON.parse(readFileSync(join(root, 'inferOS/upstream.json'), 'utf8')))
  putFile(root, IMPLEMENTATION, readFileSync(join(import.meta.dirname, 'start', 'save.ts.txt'), 'utf8'))
  for (const patch of globSync('inferOS/docs/m0/deliveries/*.patch', { cwd: root })) rmSync(join(root, patch))
  git(root, 'add', '--all')
  const start = runGit(root, ['commit-tree', git(root, 'write-tree'), '-p', upstream, '-m', 'Everything but the draft save'], IDENTITY)
  git(root, 'update-ref', 'refs/heads/m0-start', start)
  git(root, 'init', '--quiet', '--initial-branch', 'unused', folder)
  // A fetch copies only what this commit needs, unlike a clone that shares its objects.
  git(folder, 'fetch', '--quiet', '--no-tags', root, 'refs/heads/m0-start:refs/heads/start')
  git(folder, 'checkout', '--quiet', 'start')
  restore()
  return start
}

/** Looks in `folder` for any version of the implementation that was ever committed here. */
export function findOriginals(folder: string): { versions: number; found: number; refs: string[]; commits: number } {
  const source = repositoryRoot(process.cwd())
  const versions = new Set(git(source, 'log', '--all', '--format=', '--raw', '--no-abbrev', '--', IMPLEMENTATION).split('\n')
    .map((line) => line.split(/\s+/)[3] ?? '').filter((id) => /[1-9a-f]/.test(id)))
  const has = (id: string): boolean => {
    try {
      git(folder, 'cat-file', '-e', id)
      return true
    } catch {
      return false
    }
  }
  return {
    versions: versions.size, found: [...versions].filter(has).length,
    refs: git(folder, 'for-each-ref', '--format=%(refname)').split('\n'),
    commits: Number(git(folder, 'rev-list', '--all', '--count', '--', IMPLEMENTATION)),
  }
}

export const hasCommit = (folder: string, commit: string): boolean => commitOf(folder, commit) !== undefined
