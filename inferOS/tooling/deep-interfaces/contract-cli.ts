// node inferOS/tooling/deep-interfaces/contract-cli.ts [--domain <domain>] <implementation>
// node inferOS/tooling/deep-interfaces/contract-cli.ts --all
// The domain defaults to drafts. --all runs every implementation of every critical domain.
// Exits 0 when every contract case passes, 1 when one fails, 2 when it could not run.
try {
  // Imported here so that a missing package or a syntax error exits with 2, not 1.
  const { chooseTargets } = await import('../critical-domains/targets.ts')
  const args = process.argv.slice(2)
  if (args.length === 0) throw new Error('name an implementation, or use --all')
  if (args.includes('--all') && args.length > 1) throw new Error('--all takes nothing else')

  let failures = 0
  for (const { entry, suite, names } of await chooseTargets(args.filter((arg) => arg !== '--all'))) {
    for (const name of names) {
      const results = await suite.runContract(name)
      for (const { name: caseName, failure } of results) {
        console.log(failure === undefined ? `pass  ${caseName}` : `FAIL  ${caseName}\n      ${failure.split('\n')[0]}`)
      }
      const failed = results.filter(({ failure }) => failure !== undefined).length
      console.log(`\n${entry.domain} on ${name}: ${results.length - failed} passed, ${failed} failed`)
      failures += failed
    }
  }
  process.exitCode = failures > 0 ? 1 : 0
} catch (error) {
  console.error(`could not run the contract: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 2
}
