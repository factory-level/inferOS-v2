// node inferOS/tooling/test-the-tests/cli.ts search [--domain <domain>] <implementation>
//   Looks for steps that break the domain's contract and prints the smallest it finds.
// node inferOS/tooling/test-the-tests/cli.ts replay [--domain <domain>] [implementation]
//   Runs the saved regressions, by default on every implementation of every critical domain.
// The domain of a named implementation defaults to drafts.
// Exits 0 for a pass, 1 for a violation, 2 when it could not run.
import { chooseTargets, type Target } from '../critical-domains/targets.ts'

const LAW = 'inferOS-workflow-07-test-the-tests'

async function runSearch(suite: Target['suite'], name: string): Promise<boolean> {
  const found = await suite.search(name)
  if (found === undefined) {
    console.log(`${name}: no failing case found`)
    return true
  }
  console.log(`${name}: breaks the contract. [${LAW}]`)
  console.log(`seed ${found.seed}, smallest failing steps:`)
  for (const step of found.steps) console.log(`  ${JSON.stringify(step)}`)
  console.log(found.problem)
  return false
}

async function runReplay({ suite, names }: Target): Promise<boolean> {
  let passed = true
  for (const name of names) {
    for (const { name: caseName, failure } of await suite.replay(name)) {
      console.log(`${failure === undefined ? 'pass' : 'FAIL'}  ${name}: ${caseName}`)
      if (failure !== undefined) passed = false
    }
  }
  return passed
}

try {
  const [command, ...rest] = process.argv.slice(2)
  if ((command !== 'search' && command !== 'replay') || (command === 'search' && rest.length === 0)) {
    throw new Error('usage: cli.ts search [--domain <domain>] <implementation> | replay [--domain <domain>] [implementation]')
  }
  let passed = true
  for (const target of await chooseTargets(rest)) {
    if (command === 'replay') {
      console.log(`${target.entry.domain}:`)
      if (!(await runReplay(target))) passed = false
    } else {
      for (const name of target.names) if (!(await runSearch(target.suite, name))) passed = false
    }
  }
  if (!passed && command === 'replay') console.log(`a saved regression fails. [${LAW}]`)
  process.exitCode = passed ? 0 : 1
} catch (error) {
  console.error(`${LAW}: could not run: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 2
}
