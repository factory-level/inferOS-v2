#!/usr/bin/env node

// Checks that the Claude Code and Codex settings still enforce protected-paths.json:
//   node inferOS/tooling/agent-policy/check.ts [repository]
// Exits 0 if they do, 1 if a limit is missing, 2 if the check could not run.

import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { loadProtectedPaths, type ProtectedPaths } from './policy.ts'

const hookGroups = z.array(z.object({
  hooks: z.array(z.object({ args: z.array(z.string()).optional(), onFailure: z.string().optional() })),
}))
const claudeSettings = z.object({
  permissions: z.object({
    disableBypassPermissionsMode: z.string().optional(),
    allow: z.array(z.string()),
    ask: z.array(z.string()),
    deny: z.array(z.string()),
  }),
  sandbox: z.object({
    enabled: z.boolean(),
    failIfUnavailable: z.boolean(),
    filesystem: z.object({ denyRead: z.array(z.string()), denyWrite: z.array(z.string()) }),
  }),
  hooks: z.object({ PreToolUse: hookGroups.optional(), PostToolBatch: hookGroups.optional() }),
})
type ClaudeSettings = z.infer<typeof claudeSettings>

/** Reads the parts of `.claude/settings.json` this check needs. */
export function readClaudeSettings(text: string): ClaudeSettings {
  return claudeSettings.parse(JSON.parse(text))
}

/** Lists every limit in `list` that a client's settings do not carry. */
export function findGaps(
  list: ProtectedPaths, claude: ClaudeSettings, codexConfig: string, codexHooks: string,
): string[] {
  const { permissions, sandbox, hooks } = claude
  const codex = new Set(codexConfig.split('\n').map((line) => line.trim()))
  const gaps: string[] = []
  const need = (ok: boolean, gap: string) => {
    if (!ok) gaps.push(gap)
  }
  const bare = (path: string) => path.replace(/^\*\*\//, '')
  const folder = (path: string) => path.replace(/\/\*\*$/, '')

  for (const path of list.secret) {
    need(permissions.deny.includes(`Read(${bare(path)})`), `Claude Code can open ${path}`)
    need(sandbox.filesystem.denyRead.includes(`./${path}`), `Claude Code's shell can read ${path}`)
    need(codex.has(`"${path}" = "deny"`), `Codex can read ${path}`)
  }
  for (const path of list.home) {
    need(permissions.deny.some((rule) => rule === `Read(${path})` || rule === `Read(${path}/**)`),
      `Claude Code can open ${path}`)
    need(sandbox.filesystem.denyRead.includes(path), `Claude Code's shell can read ${path}`)
    need(codex.has(`"${path}" = "deny"`), `Codex can read ${path}`)
  }
  for (const path of list.protected) {
    need(permissions.deny.includes(`Edit(${bare(path)})`), `Claude Code can edit ${path}`)
    // Neither Linux sandbox takes a wildcard here, so these are left to the edit rules, hook and CI.
    if (path.startsWith('**/')) continue
    need(sandbox.filesystem.denyWrite.includes(`./${folder(path)}`),
      `Claude Code's shell can write ${path}`)
    need(codex.has(`"${folder(path)}" = "read"`), `Codex can write ${path}`)
  }
  for (const path of list.upstream) {
    need(permissions.ask.includes(`Edit(/${path})`), `Claude Code edits ${path} without asking`)
  }
  need(permissions.disableBypassPermissionsMode === 'disable', 'Claude Code can skip approvals')
  need(codex.has('approvals_reviewer = "user"'), 'Codex can approve its own requests')
  need(sandbox.enabled && sandbox.failIfUnavailable, 'Claude Code can run without its sandbox')
  need(permissions.ask.includes('Bash(dangerouslyDisableSandbox:true)'),
    'Claude Code can leave its sandbox without asking')
  const runs = (event: keyof ClaudeSettings['hooks'], blocking: boolean) =>
    hooks[event]?.some((group) => group.hooks.some((hook) =>
      (!blocking || hook.onFailure === 'block')
      && hook.args?.some((arg) => arg.endsWith('/agent-policy/hook.ts')))) ?? false
  need(runs('PostToolBatch', false), 'Claude Code does not log what its own rules refuse')
  need(runs('PreToolUse', true),
  'Claude Code does not run the policy hook, or ignores its failure')
  need(codex.has('default_permissions = "inferos"') && codex.has('extends = ":workspace"'),
    'Codex does not use the inferos permission profile')
  // Without the proxy, an enabled network is open to every host.
  const allowsHosts = /^\s*"[^"]+"\s*=\s*"allow"/m.test(codexConfig)
  need(codex.has('enabled = false') || (codex.has('network_proxy = true') && !allowsHosts),
    'Codex has network access')
  need(codexHooks.includes('/agent-policy/hook.ts'), 'Codex does not run the policy hook')
  return gaps
}

if (import.meta.main) {
  try {
    const root = resolve(process.argv[2] ?? '.')
    const read = (path: string) => readFileSync(join(root, path), 'utf8')
    const gaps = findGaps(
      loadProtectedPaths(join(root, 'inferOS/tooling/agent-policy/protected-paths.json')),
      readClaudeSettings(read('.claude/settings.json')),
      read('.codex/config.toml'),
      read('.codex/hooks.json'),
    )
    for (const gap of gaps) console.error(gap)
    console.log(gaps.length === 0 ? 'Agent policy: pass' : `Agent policy: FAIL (${gaps.length})`)
    process.exitCode = gaps.length === 0 ? 0 : 1
  } catch (error) {
    console.error('Agent policy: could not run.', error instanceof Error ? error.message : error)
    process.exitCode = 2
  }
}
