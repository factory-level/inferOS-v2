#!/usr/bin/env node
// node inferOS/apps/api-migration/cli.ts <plan|apply|check> [--project <folder>]
// Exits 0 for a pass, 1 when something blocks, 2 when it could not run. See docs/api-migrations.md.
//
// Loads the command inside a try block: Node exits with 1 when an import fails, for example before
// dependencies are installed, and 1 would claim that something was found.

try {
  const { runCommand } = await import('./command.ts')
  process.exitCode = runCommand(process.argv.slice(2), (line) => console.log(line))
} catch (error) {
  console.error('api-migration: incomplete, the tool could not start')
  console.error(error)
  process.exitCode = 2
}
