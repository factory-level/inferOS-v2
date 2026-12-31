#!/usr/bin/env node
// Runs the fast checks from a client's hooks. Codex and Claude Code send the same input:
//   node inferOS/tooling/verify/hook.ts edit    after a tool call that may have changed files
//   node inferOS/tooling/verify/hook.ts stop    when the agent wants to end its turn
// Exit 2 sends stderr to the agent. Both clients ignore exit 1, so a crash here must not use it.

const event = process.argv[2]
let input = ''
try {
  if (event !== 'edit' && event !== 'stop') throw new Error('usage: hook.ts <edit|stop>')
  // Read first: a crash below still has to know whether the agent was already sent back.
  input = await (await import('node:stream/consumers')).text(process.stdin)
  const { respond } = await import('./hook-response.ts')
  const { exitCode, stdout, stderr } = await respond(event, input)
  if (stdout !== '') console.log(stdout)
  if (stderr !== '') console.error(stderr)
  process.exitCode = exitCode
} catch (error) {
  const message = `inferOS checks could not run, which is not a pass. ${error instanceof Error ? error.message : String(error)}`
  // Once is enough: the agent cannot fix a hook that does not start, and would be sent back forever.
  // Matched as text, because the packages that parse the input may be what is missing.
  if (event === 'stop' && /"stop_hook_active"\s*:\s*true/.test(input)) {
    console.log(JSON.stringify({ systemMessage: `Stopped without a pass. ${message}` }))
  } else {
    console.error(message)
    process.exitCode = 2
  }
}
