#!/usr/bin/env node
// node inferOS/apps/trial-replay/cli.ts demo [--out <new folder>]
// node inferOS/apps/trial-replay/cli.ts replay <case> --digest <digest>
// Exits 0 for a pass, 1 for a case or step that did not go as expected and 2 when it could not run.
try {
  const { runCommand } = await import('./command.ts')
  process.exitCode = await runCommand(process.argv.slice(2), console.log)
} catch (error) {
  // A validation or file error can quote its input, so only our own messages are shown.
  const isOurs = error instanceof Error && error.constructor === Error && !('code' in error)
  console.error(`trial-replay: could not run: ${isOurs ? error.message : 'the arguments, files or dependencies are not usable'}`)
  process.exitCode = 2
}
