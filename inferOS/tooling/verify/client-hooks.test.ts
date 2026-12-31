import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { z } from 'zod'

const ROOT = join(import.meta.dirname, '../../..')

const settings = z.object({
  hooks: z.record(z.string(), z.array(z.object({
    matcher: z.string().optional(),
    hooks: z.array(z.object({
      command: z.string(), args: z.array(z.string()).optional(), timeout: z.number(), onFailure: z.string().optional(),
    })),
  }))),
})

/** The groups for one event that run our hook, with command and arguments as one text. */
function wiring(file: string, event: string) {
  const json: unknown = JSON.parse(readFileSync(join(ROOT, file), 'utf8'))
  return (settings.parse(json).hooks[event] ?? []).flatMap(({ matcher = '', hooks }) =>
    hooks.map((hook) => ({ ...hook, matcher, line: [hook.command, ...(hook.args ?? [])].join(' ') })))
    .filter(({ line }) => line.includes('inferOS/tooling/verify/hook.ts'))
}

it.each([
  ['.claude/settings.json', ['Edit', 'Write', 'NotebookEdit', 'Bash']],
  ['.codex/hooks.json', ['apply_patch', 'Bash']],
])('%s runs the fast checks after edits and at the end of a turn', (file, tools) => {
  const [edit, ...moreEdits] = wiring(file, 'PostToolUse')
  const [stop, ...moreStops] = wiring(file, 'Stop')
  expect([moreEdits, moreStops]).toEqual([[], []])
  expect(edit?.line).toMatch(/hook\.ts"? edit$/)
  expect(stop?.line).toMatch(/hook\.ts"? stop$/)
  expect(edit?.matcher.split('|')).toEqual(expect.arrayContaining(tools))
  // The hook gives up by itself after 100 seconds, with a clear message. The client must wait for that.
  expect(edit?.timeout).toBeGreaterThan(100)
  expect(stop?.timeout).toBeGreaterThan(100)
})

// Outside a Git repository the hook fails before any check, as it does without installed packages.
it.each([
  ['edit', false, 2], ['edit', true, 2], ['stop', false, 2], ['stop', true, 0],
])('a hook that cannot start answers "%s" (sent back before: %s) with exit %i', (event, continued, exitCode) => {
  const run = spawnSync('node', [join(import.meta.dirname, 'hook.ts'), event], {
    encoding: 'utf8', input: JSON.stringify({ cwd: tmpdir(), stop_hook_active: continued }),
  })
  expect(run.status).toBe(exitCode)
  // Never silent: the agent hears it first, then the person.
  expect(exitCode === 0 ? run.stdout : run.stderr).toContain('could not run, which is not a pass')
})
