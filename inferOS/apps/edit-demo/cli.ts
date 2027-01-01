// node inferOS/apps/edit-demo/cli.ts <one-file|refactor|slow|regression|unavailable>
// node inferOS/apps/edit-demo/cli.ts timings <one-file|refactor> [rounds]
// Exits 0 if the example went as described, 1 if it did not, and 2 if it could not run. The verdicts on
// the sample code are inside the record. Timings are advisory and never decide the exit code of a check.
try {
  // Imported here so that a missing file or a syntax error exits with 2, not 1.
  const { availableParallelism, loadavg } = await import('node:os')
  const { z } = await import('zod')
  const { createFixture } = await import('./fixture.ts')
  const { measure, scenarios } = await import('./scenarios.ts')
  const [name, scenario, rounds, ...extra] = process.argv.slice(2)
  if (extra.length > 0 || (name !== 'timings' && scenario !== undefined)) throw new Error('unexpected argument')
  const run = name === 'timings'
    ? { scenario: z.enum(['one-file', 'refactor']).parse(scenario), rounds: z.coerce.number().int().min(1).max(50).parse(rounds ?? 2) }
    : z.enum(['one-file', 'refactor', 'slow', 'regression', 'unavailable']).parse(name)

  const machine = { processors: availableParallelism(), loadAtStart: Math.round(loadavg()[0] ?? 0) }
  const fixture = await createFixture()
  try {
    const { sampleFiles } = await import('./sample.ts')
    fixture.write(sampleFiles('Weekly plan'))
    const { expectations, ...record } = typeof run === 'string'
      ? scenarios[run](fixture) : measure(fixture, run.scenario, run.rounds)
    const expected = { ...expectations, 'the checks were not edited': fixture.checksUnchanged() }
    const met = Object.values(expected).every(Boolean)
    console.log(JSON.stringify({
      command: ['node inferOS/apps/edit-demo/cli.ts', ...process.argv.slice(2)].join(' '),
      checkedRevision: fixture.base, machine, setupMs: fixture.setupMs, ...record, expectations: expected, asDescribed: met,
    }, null, 2))
    process.exitCode = met ? 0 : 1
  } finally {
    fixture.dispose()
  }
} catch (error) {
  console.error(`edit demo: could not run: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 2
}
