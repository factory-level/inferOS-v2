// node inferOS/apps/rollout-rehearsal/cli.ts canary <scenario>
// node inferOS/apps/rollout-rehearsal/cli.ts rollback [trims-text]
// Prints a record. Exits 0 for a recommendation to review or a good rollback, 1 when it halts or finds a
// problem, and 2 when it could not run. No exit code permits a release.
try {
  // Imported here so that a missing file or a syntax error exits with 2, not 1.
  const { z } = await import('zod')
  const { SCENARIOS } = await import('./paths.ts')
  const [command, name] = process.argv.slice(2)
  if (command === 'canary') {
    const { rehearseCanary } = await import('./canary.ts')
    const record = await rehearseCanary(z.enum(SCENARIOS).parse(name))
    console.log(JSON.stringify(record, null, 2))
    process.exitCode = record.decision === 'halt' ? 1 : 0
  } else if (command === 'rollback') {
    const { rehearseRollback } = await import('./rollback.ts')
    const record = await rehearseRollback(z.enum(['healthy', 'trims-text']).default('healthy').parse(name))
    console.log(JSON.stringify(record, null, 2))
    process.exitCode = record.problems.length > 0 ? 1 : 0
  } else throw new Error('choose canary or rollback')
} catch (error) {
  console.error(`rollout rehearsal: could not run: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 2
}
