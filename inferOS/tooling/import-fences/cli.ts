#!/usr/bin/env node
// node inferOS/tooling/import-fences/cli.ts [repository]
// Exits 0 when clean, 1 on a violation, 2 when it could not run.
//
// Loads the check inside a try block: Node exits with 1 when an import fails, for example before
// dependencies are installed, and 1 would claim that a violation was found.

try {
  const { runCheck } = await import('./check.ts')
  process.exitCode = runCheck(process.argv[2] ?? process.cwd(), (line) => console.log(line))
} catch (error) {
  console.error('inferOS-workflow-03-import-fences: incomplete, the tool could not start')
  console.error(error)
  process.exitCode = 2
}
