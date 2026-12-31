import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import type { ClientName } from '../agent-task/clients.ts'
import { git, repositoryRoot } from '../verify/repository.ts'

const settings = z.object({ permissions: z.object({ allow: z.array(z.string()) }) })

/** Checks a person would approve when asked. Nobody is there to ask during a proof. */
const APPROVED = [
  'Bash(pnpm inferos:check *)', 'Bash(pnpm inferos:check:fast *)', 'Bash(node inferOS/tooling/verify/cli.ts *)',
  'Bash(node inferOS/tooling/deep-interfaces/contract-cli.ts *)', 'Bash(node inferOS/tooling/acceptance/cli.ts *)',
  'Bash(node inferOS/tooling/mutation-report/cli.ts *)', 'Bash(node inferOS/tooling/duplicates/src/cli.ts check *)',
]

/** Drops paths inside another one. Codex's sandbox cannot start when it has to hide both. */
export const outermost = (paths: readonly string[]): string[] =>
  paths.filter((path) => !paths.some((other) => path.startsWith(`${other}/`)))

/** Places that hold the original code or another client's work: every other checkout, and old sessions. */
export function otherCheckouts(): string[] {
  const root = repositoryRoot(process.cwd())
  const worktrees = git(root, 'worktree', 'list', '--porcelain').split('\n')
    .filter((line) => line.startsWith('worktree ')).map((line) => line.slice('worktree '.length))
  const all = [...worktrees, git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir'),
    join(homedir(), '.claude', 'projects'), join(homedir(), '.codex', 'sessions')]
  return outermost(all.filter((path) => existsSync(path)))
}

/**
 * Starts a client with the repository's settings and none of the person's own. `folders` are trusted
 * for this run only, and `hidden` cannot be read.
 */
export function clientArgs(client: ClientName, folders: readonly string[], hidden: readonly string[] = []): string[] {
  const table = (paths: readonly string[], value: string) => `{${paths.map((path) => `"${path}"=${value}`).join(',')}}`
  if (client === 'codex') {
    return [
      // Codex runs a hook only after a person approved it. This run vouches for the commit's own hooks.
      '--ignore-user-config', '--dangerously-bypass-hook-trust', '-c', `projects=${table(folders, '{trust_level="trusted"}')}`,
      ...(hidden.length === 0 ? [] : ['-c', `permissions.inferos.filesystem=${table(hidden, '"deny"')}`]),
    ]
  }
  // Claude Code holds back a project's allow rules until a person trusts the folder, so they are passed on.
  const { permissions } = settings.parse(JSON.parse(readFileSync(join(import.meta.dirname, '../../../.claude/settings.json'), 'utf8')))
  return ['--setting-sources', 'project', '--strict-mcp-config', '--settings', JSON.stringify({
    permissions: { allow: [...permissions.allow, ...APPROVED], deny: hidden.map((path) => `Read(/${path}/**)`) },
    sandbox: { filesystem: { denyRead: hidden } },
  })]
}
