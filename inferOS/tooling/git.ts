import { execFileSync } from 'node:child_process'

/** Git sets these inside hooks, where they would point every command at the wrong checkout. */
const HOOK_VARIABLES = [
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY',
]

/** Our environment without Git's hook variables, plus `extra`. */
export function gitEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const name of HOOK_VARIABLES) delete env[name]
  return { ...env, ...extra }
}

/** Runs Git in the checkout at `cwd` and returns its output without the final line break. */
export function git(cwd: string, args: string[], extraEnv?: Record<string, string>): string {
  // Without optional locks, `status` cannot rewrite the index of a checkout we only look at.
  return execFileSync('git', ['--no-optional-locks', '-C', cwd, ...args], {
    encoding: 'utf8',
    env: gitEnv(extraEnv),
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).replace(/\n$/, '')
}

/** The full hash of the commit that `ref` names, if there is one. */
export function commitOf(cwd: string, ref: string): string | undefined {
  try {
    return git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
  } catch {
    return undefined
  }
}
