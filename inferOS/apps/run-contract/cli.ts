// node inferOS/apps/run-contract/cli.ts demo              every demonstration, in short
// node inferOS/apps/run-contract/cli.ts demo <scenario>   one, step by step
// node inferOS/apps/run-contract/cli.ts example           a made-up manifest
// node inferOS/apps/run-contract/cli.ts check <file|->    checks a manifest
// Exits 0 for passed, 1 for failed and 2 for unavailable, or when it could not run. Plain `demo` exits 0
// when every demonstration ended as it should. Needs no installed packages.
try {
  // Imported here so that a missing file or a syntax error exits with 2, not 1.
  const { readFileSync } = await import('node:fs')
  const { syntheticManifest } = await import('../../libs/workshop-run/fixtures.ts')
  const { parseManifest } = await import('../../libs/workshop-run/index.ts')
  const { SCENARIOS, runScenario } = await import('./scenarios.ts')
  const [command, name, ...extra] = process.argv.slice(2)
  const exitCodes = { passed: 0, failed: 1, unavailable: 2 }

  if (extra.length > 0) throw new Error('too many arguments')
  if (command === 'demo' && name === undefined) {
    const expected = {
      positive: 'passed', failure: 'failed', corrected: 'passed', unavailable: 'unavailable', crash: 'passed', refusals: 'passed',
    } as const
    for (const scenario of SCENARIOS) {
      const { result, conclusions } = runScenario(scenario)
      const isExpected = result === expected[scenario]
      if (!isExpected) process.exitCode = 1
      console.log(`${isExpected ? 'as expected' : 'UNEXPECTED '}  ${scenario}: ${result}`)
      for (const conclusion of conclusions) console.log(`               ${conclusion}`)
    }
    console.log('\nA rehearsal with made-up sessions. No account was contacted.')
  } else if (command === 'demo') {
    const scenario = SCENARIOS.find((each) => each === name)
    if (!scenario) throw new Error(`choose one of ${SCENARIOS.join(', ')}`)
    const { result, conclusions, log } = runScenario(scenario)
    console.log([...log, '', ...conclusions, `Result: ${result}. A rehearsal with made-up sessions.`].join('\n'))
    process.exitCode = exitCodes[result]
  } else if (command === 'example' && name === undefined) {
    console.log(JSON.stringify(syntheticManifest(), null, 2))
  } else if (command === 'check' && name !== undefined) {
    const value: unknown = JSON.parse(readFileSync(name === '-' ? 0 : name, 'utf8'))
    const parsed = parseManifest(value)
    console.log(parsed.ok ? 'valid workshop-run/v1 manifest' : parsed.problems.join('\n'))
    process.exitCode = parsed.ok ? 0 : 1
  } else throw new Error('choose demo [scenario], example or check <file>')
} catch (error) {
  // A syntax error quotes the file, which may hold what a manifest must not.
  const reason = error instanceof SyntaxError ? 'not valid JSON' : error instanceof Error ? error.message : 'unknown error'
  console.error(`run contract: could not run: ${reason}`)
  process.exitCode = 2
}
