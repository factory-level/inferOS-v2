// node inferOS/tooling/runtime-invariants/cli.ts [subject]
// Exits 0 when every faulty save is stopped and traces stay private, 1 when not, 2 when it could not run.
const RULE = 'inferOS-workflow-05-deep-interfaces'

try {
  // Imported here so that a missing file or a syntax error exits with 2, not 1.
  const { checkInvariants } = await import('./invariants.ts')
  const { REAL, subjects } = await import('./subjects.ts')
  const name = process.argv[2] ?? REAL
  const subject = Object.hasOwn(subjects, name) ? subjects[name] : undefined
  if (subject === undefined) throw new Error(`choose one of: ${Object.keys(subjects).join(', ')}`)
  const results = await checkInvariants(subject)
  if (results.length === 0) throw new Error('nothing was checked')
  for (const { name: checked, failure } of results) {
    console.log(failure === undefined ? `pass  ${checked}` : `FAIL  ${checked}. Reason: ${failure}`)
  }
  const failed = results.filter(({ failure }) => failure !== undefined).length
  console.log(`${RULE}: ${results.length - failed} runtime invariants held, ${failed} did not`)
  process.exitCode = failed > 0 ? 1 : 0
} catch (error) {
  console.error(`${RULE}: could not run: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 2
}
