#!/usr/bin/env node
// Runs the fast checks from a client's hooks. Codex and Claude Code send the same input:
//   node inferOS/tooling/verify/hook.ts edit    after a tool call that may have changed files
//   node inferOS/tooling/verify/hook.ts stop    when the agent wants to end its turn
// Exit 2 sends stderr to the agent. Both clients ignore exit 1, so a crash here must not use it.

const event = process.argv[2]
try {
  if (event !== 'edit' && event !== 'stop') throw new Error('usage: hook.ts <edit|stop>')
  const [{ respond }, { text }] = await Promise.all([import('./hook-response.ts'), import('node:stream/consumers')])
  const { exitCode, stdout, stderr } = await respond(event, await text(process.stdin))
  if (stdout !== '') console.log(stdout)
  if (stderr !== '') console.error(stderr)
  process.exitCode = exitCode
} catch (error) {
  console.error(`inferOS checks could not run, which is not a pass. ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 2
}
