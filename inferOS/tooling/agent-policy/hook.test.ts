import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { findGaps, readClaudeSettings } from './check.ts'
import { parseObject } from './json.ts'
import { loadProtectedPaths } from './policy.ts'

const root = resolve(import.meta.dirname, '../../..')
const SECRET = 'value-that-must-not-be-logged'
let folder: string
let log: string

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'policy-log-'))
  log = join(folder, 'log.jsonl')
})
afterEach(() => rmSync(folder, { recursive: true }))

function run(client: string, event: unknown, logFile = log) {
  const result = spawnSync('node', [join(import.meta.dirname, 'hook.ts'), client], {
    input: typeof event === 'string' ? event : JSON.stringify(event),
    encoding: 'utf8',
    env: { ...process.env, INFEROS_POLICY_LOG: logFile },
  })
  expect(result.status).toBe(0)
  return result.stdout === '' ? undefined : parseObject(result.stdout)['hookSpecificOutput']
}
const bash = (command: string, extra = {}) => ({
  hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: root, ...extra,
})

it('denies in both clients and logs only the decision', () => {
  const event = bash(`TOKEN=${SECRET} wrangler deploy`, { permission_mode: 'bypassPermissions' })
  for (const client of ['claude', 'codex']) {
    expect(run(client, event)).toMatchObject({ permissionDecision: 'deny' })
  }
  const text = readFileSync(log, 'utf8')
  expect(text).not.toContain(SECRET)
  expect(text).not.toContain('wrangler')
  const [first] = text.trim().split('\n').map(parseObject)
  expect(first).toEqual({
    time: expect.any(String), client: 'claude', event: 'PreToolUse', mode: 'bypassPermissions',
    decision: 'deny', rule: 'deploy',
  })
})

it('asks in Claude Code, and leaves asking to the command rules in Codex', () => {
  expect(run('claude', bash('git push'))).toMatchObject({ permissionDecision: 'ask' })
  expect(run('codex', bash('git push'))).toBeUndefined()
  expect(run('claude', bash('git status'))).toBeUndefined()
})

it('refuses a Codex approval request for something denied', () =>
  expect(run('codex', bash('wrangler deploy', { hook_event_name: 'PermissionRequest' })))
    .toMatchObject({ decision: { behavior: 'deny' } }))

it('logs a file call that Claude Code refused by itself', () => {
  const call = (tool_name: string, tool_input: object, tool_response: string) => ({ tool_name, tool_input, tool_response })
  const refused = '<tool_use_error>File is in a directory that is denied by your permission settings.</tool_use_error>'
  expect(run('claude', {
    hook_event_name: 'PostToolBatch', cwd: root, tool_calls: [
      call('Read', { file_path: join(root, '.env') }, refused),
      call('Edit', { file_path: join(root, '.github/a.yml'), old_string: SECRET, new_string: 'x' }, refused),
      call('Read', { file_path: join(root, 'README.md') }, `1\t${refused}`),
    ],
  })).toBeUndefined()
  const lines = readFileSync(log, 'utf8')
  expect(lines).not.toContain(SECRET)
  expect(lines.trim().split('\n').map((line) => parseObject(line)['rule'])).toEqual(['secret-read', 'protected-edit'])
})

it('denies when it cannot read the call or write the log', () => {
  expect(run('claude', `not json ${SECRET}`)).toMatchObject({ permissionDecision: 'deny' })
  expect(readFileSync(log, 'utf8')).not.toContain(SECRET)
  expect(run('claude', bash('ls'), join(folder, 'missing', 'log')))
    .toMatchObject({ permissionDecision: 'deny' })
})

it('finds no gap in the real settings, and one for each limit removed', () => {
  const read = (path: string) => readFileSync(join(root, path), 'utf8')
  const list = loadProtectedPaths()
  const claude = () => readClaudeSettings(read('.claude/settings.json'))
  const codex = read('.codex/config.toml')
  const hooks = read('.codex/hooks.json')
  expect(findGaps(list, claude(), codex, hooks)).toEqual([])

  const weaker = claude()
  weaker.permissions.deny = weaker.permissions.deny.filter((rule) => rule !== 'Edit(.github/**)')
  weaker.sandbox.enabled = false
  delete weaker.permissions.disableBypassPermissionsMode
  expect(findGaps(list, weaker, codex.replace('"~/.ssh" = "deny"', '').replace('network_proxy = true', '').replace('"user"', '"auto_review"'), '{}')).toEqual([
    'Codex can read ~/.ssh',
    'Claude Code can edit .github/**',
    'Claude Code can skip approvals',
    'Codex can approve its own requests',
    'Claude Code can run without its sandbox',
    'Codex has network access',
    'Codex does not run the policy hook',
  ])
})
