// node inferOS/tooling/test-the-tests/cli.ts search <implementation>
//   Looks for steps that break the drafts contract and prints the smallest it finds.
// node inferOS/tooling/test-the-tests/cli.ts replay [implementation]
//   Runs the saved regressions, by default on every implementation that must pass.
// Exits 0 for a pass, 1 for a violation, 2 when it could not run.
import { implementations, knownBad } from '../deep-interfaces/subjects.ts'
import { regressions } from './regressions.ts'
import { search } from './search.ts'
import { runSteps } from './steps.ts'

const LAW = 'inferOS-workflow-07-test-the-tests'
const names = [...Object.keys(implementations), ...Object.keys(knownBad)]

function find(name: string) {
  const open = implementations[name] ?? knownBad[name]?.open
  if (open === undefined) throw new Error(`choose one of: ${names.join(', ')}`)
  return open
}

async function runSearch(name: string): Promise<boolean> {
  const found = await search(find(name))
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

async function runReplay(name: string): Promise<boolean> {
  const open = find(name)
  let passed = true
  for (const { foundOn, steps } of regressions) {
    const failure = await runSteps(open, steps).then(() => undefined, (error: unknown) => error)
    console.log(`${failure === undefined ? 'pass' : 'FAIL'}  ${name}: the case found on ${foundOn}`)
    if (failure !== undefined) passed = false
  }
  return passed
}

try {
  const [command, name] = process.argv.slice(2)
  let passed = true
  if (command === 'search' && name !== undefined) {
    passed = await runSearch(name)
  } else if (command === 'replay') {
    if (regressions.length === 0) throw new Error('no regressions are saved')
    for (const each of name === undefined ? Object.keys(implementations) : [name]) {
      if (!(await runReplay(each))) passed = false
    }
    if (!passed) console.log(`a saved regression fails. [${LAW}]`)
  } else {
    throw new Error('usage: cli.ts search <implementation> | replay [implementation]')
  }
  process.exitCode = passed ? 0 : 1
} catch (error) {
  console.error(`${LAW}: could not run: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 2
}
