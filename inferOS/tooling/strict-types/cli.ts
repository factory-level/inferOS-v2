#!/usr/bin/env node
// Loads the command inside a try block: Node exits with 1 when an import fails, for example before
// dependencies are installed, and 1 would claim that a violation was found.

try {
  const { runCheck } = await import('./command.ts')
  process.exitCode = runCheck(process.cwd(), (line) => console.log(line))
} catch (error) {
  console.error('inferOS-workflow-10-strict-types: incomplete, the tool could not start')
  console.error(error)
  process.exitCode = 2
}
