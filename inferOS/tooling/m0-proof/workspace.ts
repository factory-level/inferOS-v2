import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { redact } from '../agent-task/redact.ts'
import { makeClone } from '../verify/clone.ts'
import { git, repositoryRoot } from '../verify/repository.ts'

/** A throwaway clone of the last commit. Deliberate mistakes are only ever made in one of these. */
export interface Workspace {
  /** Holds the clone, and has room for others beside it. */
  scratch: string
  root: string
  /** The commit under test. */
  commit: string
  /** Puts the clone back to `commit`. Installed packages stay. */
  restore(): void
  remove(): void
}

export async function createWorkspace(say: (line: string) => void): Promise<Workspace> {
  const source = repositoryRoot(process.cwd())
  const commit = git(source, 'rev-parse', 'HEAD')
  if (git(source, 'status', '--porcelain') !== '') say('Note: uncommitted work is not part of this run.')
  // Not in the temp folder, which the clients' sandboxes leave writable.
  const cache = join(homedir(), '.cache', 'inferos')
  mkdirSync(cache, { recursive: true })
  const scratch = mkdtempSync(join(cache, 'm0-proof-'))
  const root = join(scratch, 'clone')
  const remove = () => rmSync(scratch, { recursive: true, force: true })
  try {
    say(`Preparing a clean clone of ${commit.slice(0, 9)}`)
    await makeClone(source, root)
  } catch (error) {
    remove()
    throw error
  }
  const restore = () => {
    git(root, 'reset', '--quiet', '--hard', commit)
    git(root, 'clean', '--quiet', '-fd')
  }
  return { scratch, root, commit, restore, remove }
}

/** Makes text safe to show or publish: no secrets, home folder or temporary paths. */
export function publishable(text: string): string {
  return redact(text).replaceAll(/[^\s'"]*\/m0-proof-\w+/g, '<scratch>')
}
