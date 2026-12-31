#!/usr/bin/env node
// Loads the command inside a try block: Node exits with 1 when an import fails, for example before
// dependencies are installed, and 1 would claim that the task stopped with a handoff.

try {
  const [{ runAgentTask }, { CannotRun }] = await Promise.all([import('./command.ts'), import('./errors.ts')])
  try {
    process.exitCode = await runAgentTask(process.argv.slice(2), process.cwd(), (line) => console.log(line))
  } catch (error) {
    if (!(error instanceof CannotRun)) throw error
    console.error(error.message)
    process.exitCode = 2
  }
} catch (error) {
  console.error('agent-task: could not run')
  console.error(error)
  process.exitCode = 2
}
