// node inferOS/apps/workshop-journey/cli.ts check|seed|observe <manifest>
// `run` also needs Playwright: see inferOS/docs/workshop-journey.md.
try {
  // Imported here so that a missing file or a syntax error exits with 2, not 1.
  const { main } = await import('./main.ts')
  process.exitCode = await main(process.argv.slice(2))
} catch {
  console.error('workshop journey: incomplete: the driver could not start')
  process.exitCode = 2
}
