import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Our environment without color, or the variables that point Git at another checkout inside a hook. */
export function plainEnvironment(): NodeJS.ProcessEnv {
  const kept = Object.entries(process.env).filter(([name]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|PREFIX|COMMON_DIR|OBJECT_DIRECTORY)$/.test(name))
  return { ...Object.fromEntries(kept), NO_COLOR: '1', FORCE_COLOR: '0' }
}

export const git = (cwd: string, ...args: string[]): string => gitWith({}, cwd, ...args)

export function gitWith(env: NodeJS.ProcessEnv, cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8', env: { ...plainEnvironment(), ...env }, maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  })
}

export const checkoutRoot = (cwd: string): string => git(cwd, 'rev-parse', '--show-toplevel').trimEnd()

/** The commit, and an ID for the content of every file Git can see. The checkout's own index is not used. */
export function contentId(root: string): string {
  const scratch = mkdtempSync(join(tmpdir(), 'm0-proof-index-'))
  try {
    const env = { GIT_INDEX_FILE: join(scratch, 'index') }
    gitWith(env, root, 'read-tree', 'HEAD')
    gitWith(env, root, 'add', '--all')
    return `${git(root, 'rev-parse', 'HEAD').trimEnd()} ${gitWith(env, root, 'write-tree').trimEnd()}`
  } finally {
    rmSync(scratch, { recursive: true })
  }
}
