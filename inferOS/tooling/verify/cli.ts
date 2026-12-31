#!/usr/bin/env node
// The one entry point for hooks, people and CI. See inferOS/docs/verification.md.
// Loads the command inside a try block: Node exits with 1 when an import fails, and 1 would claim
// that a violation was found.

try {
  const { main } = await import('./command.ts')
  process.exitCode = await main(process.argv.slice(2))
} catch (error) {
  console.error('inferOS checks: NOT RUN.', error instanceof Error ? error.message : error)
  process.exitCode = 2
}
