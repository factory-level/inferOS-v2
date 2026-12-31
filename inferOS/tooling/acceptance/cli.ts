// node inferOS/tooling/acceptance/cli.ts [--domain <domain>] [implementation]
// Tests the critical requirements of every critical domain on every real implementation, or on the
// one named. The domain of a named implementation defaults to drafts.
// Exits 0 when all hold, 1 when one is violated, 2 when it could not run.
import { join } from 'node:path'

const LAW = 'inferOS-workflow-08-acceptance-tests'

try {
  // Imported here so that a missing package or a syntax error exits with 2, not 1.
  const { chooseTargets } = await import('../critical-domains/targets.ts')
  const { readRequirements } = await import('./check.ts')

  let violated = 0
  for (const { entry, suite, names } of await chooseTargets(process.argv.slice(2))) {
    const requirements = readRequirements(join(import.meta.dirname, '../..', entry.requirements))
    let violations = 0
    for (const name of names) {
      for (const { id, statement, failure } of await suite.runAcceptance(name, requirements)) {
        if (failure !== undefined) violations += 1
        console.log(failure === undefined
          ? `pass  ${id} on ${name}: ${statement}`
          : `FAIL  ${id} on ${name}: ${statement} Reason: ${failure.split('\n')[0]}`)
      }
    }
    console.log(`${LAW}: ${entry.domain}: ${requirements.length} requirements tested on ${names.join(' and ')}, ${violations} violated`)
    violated += violations
  }
  process.exitCode = violated > 0 ? 1 : 0
} catch (error) {
  console.error(`${LAW}: could not run: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 2
}
