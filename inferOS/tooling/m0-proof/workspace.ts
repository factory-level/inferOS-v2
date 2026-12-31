import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { redact } from '../agent-task/redact.ts'
import { git, repositoryRoot } from '../verify/repository.ts'
import { execute } from './execute.ts'

/** A throwaway clone of the last commit. Deliberate mistakes are only ever made in one of these. */
export interface Workspace {
  root: string
  /** The commit under test. */
  commit: string
  /** Puts the clone back to `commit`. Installed packages stay. */
  restore(): void
  remove(): void
}

export async function createWorkspace(say: (line: string) => void): Promise<Workspace> {
  const source = repositoryRoot(process.cwd())
  const commit = git(source, 'rev-parse', 'HEAD').trimEnd()
  if (git(source, 'status', '--porcelain') !== '') say('Note: uncommitted work is not part of this run.')
  const scratch = mkdtempSync(join(tmpdir(), 'm0-proof-'))
  const root = join(scratch, 'clone')
  const remove = () => rmSync(scratch, { recursive: true, force: true })
  try {
    say(`Preparing a clean clone of ${commit.slice(0, 9)}`)
    git(source, 'clone', '--quiet', '--shared', '--no-checkout', source, root)
    git(root, 'checkout', '--quiet', '--detach', commit)
    await install(root)
  } catch (error) {
    remove()
    throw error
  }
  const restore = () => {
    git(root, 'reset', '--quiet', '--hard', commit)
    git(root, 'clean', '--quiet', '-fd')
  }
  return { root, commit, restore, remove }
}

export async function install(cwd: string): Promise<void> {
  const { code, output } = await execute(['pnpm', 'install', '--frozen-lockfile', '--prefer-offline'], { cwd })
  if (code !== 0) throw new Error(`pnpm install failed: ${output.slice(-500)}`)
}

/** Writes a file at `path` in the clone, creating its folders. */
export function put(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}

/** Makes text safe to show or publish: no secrets, home folder or temporary paths. */
export function publishable(text: string): string {
  return redact(text).replaceAll(/[^\s'"]*\/m0-proof-\w+/g, '<scratch>')
}
