// node inferOS/apps/host-bridge/cli.ts [scenario]
// Runs one demo, or all of them, with a scripted client. Needs no client, account or network.
// Exits 0 when each ends as documented, 1 when one does not and 2 when it could not run.
try {
  // Imported here so that a missing file or a syntax error exits with 2, not 1.
  const { z } = await import('zod')
  const { runScenario, SCENARIOS } = await import('./scenarios.ts')
  const [name] = process.argv.slice(2)
  const chosen = name === undefined ? SCENARIOS : [z.enum(SCENARIOS).parse(name)]
  let failed = 0
  for (const scenario of chosen) {
    const { lines, problems } = await runScenario(scenario)
    console.log([`== ${scenario}`, ...lines, ...problems.map((problem) => `PROBLEM ${problem}`), ''].join('\n'))
    if (problems.length > 0) failed += 1
  }
  console.log(`host bridge: ${chosen.length - failed} passed, ${failed} failed`)
  process.exitCode = failed > 0 ? 1 : 0
} catch (error) {
  console.error(`host bridge: could not run: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 2
}
