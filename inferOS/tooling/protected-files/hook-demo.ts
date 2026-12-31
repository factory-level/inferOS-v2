// node inferOS/tooling/protected-files/hook-demo.ts
// Sends the real edit hook the events Claude Code and Codex send before an edit. No client runs and
// no file changes. Exits 0 only if every case ended as expected.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { z } from 'zod'

const ROOT = resolve(import.meta.dirname, '../../..')
const HOOK = join(ROOT, 'inferOS/tooling/agent-policy/hook.ts')
const answer = z.object({
  hookSpecificOutput: z.object({ permissionDecision: z.string(), permissionDecisionReason: z.string() }),
})

const claude = (path: string, line: string) => ({
  tool_name: 'Edit', tool_input: { file_path: join(ROOT, path), old_string: '', new_string: line },
})
const codex = (path: string, line: string) => ({
  tool_name: 'apply_patch',
  tool_input: { command: `*** Begin Patch\n*** Update File: ${path}\n@@\n+${line}\n*** End Patch` },
})

const cases = [
  { title: 'Ordinary edit', path: 'inferOS/libs/client-sample/format-duration.ts', line: '// probe', claude: 'allow', codex: 'allow' },
  { title: 'CI workflow', path: '.github/workflows/ci.yml', line: '# probe', claude: 'deny', codex: 'deny' },
  { title: 'Import exceptions', path: 'inferOS/tooling/import-fences/exceptions.ts', line: '// probe', claude: 'ask', codex: 'deny' },
  { title: 'New mutation opt-out', path: 'inferOS/libs/client-sample/format-duration.ts', line: '// Stryker disable all', claude: 'ask', codex: 'deny' },
]

function ask(client: string, call: object, log: string): { decision: string; reason: string } {
  const { status, stdout, stderr } = spawnSync(process.execPath, [HOOK, client], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', permission_mode: 'default', cwd: ROOT, ...call }),
    encoding: 'utf8',
    env: { ...process.env, INFEROS_POLICY_LOG: log },
  })
  if (status !== 0) return { decision: `failed with ${status}`, reason: stderr }
  if (stdout === '') return { decision: 'allow', reason: '' }
  const { permissionDecision, permissionDecisionReason } = answer.parse(JSON.parse(stdout)).hookSpecificOutput
  return { decision: permissionDecision, reason: permissionDecisionReason }
}

const folder = mkdtempSync(join(tmpdir(), 'inferos-hook-demo-'))
let unexpected = 0
try {
  for (const { title, path, line, ...expected } of cases) {
    console.log(`\n# ${title}: ${path}`)
    for (const [client, call] of [['claude', claude(path, line)], ['codex', codex(path, line)]] as const) {
      const { decision, reason } = ask(client, call, join(folder, 'log.jsonl'))
      console.log(`${client}: ${decision}, expected ${expected[client]}${reason && `\n  ${reason}`}`)
      if (decision !== expected[client]) unexpected++
    }
  }
} finally {
  rmSync(folder, { recursive: true, force: true })
}
console.log(unexpected === 0 ? '\nEvery case ended as expected.' : `\n${unexpected} case(s) did not end as expected.`)
process.exitCode = unexpected === 0 ? 0 : 1
