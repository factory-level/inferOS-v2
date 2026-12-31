// node inferOS/tooling/deep-interfaces/contract-cli.ts <implementation>
// Exits 0 when every contract case passes, 1 when one fails, 2 when it could not run.
import { runContract } from './run-contract.ts'
import { implementations, knownBad } from './subjects.ts'

const names = [...Object.keys(implementations), ...Object.keys(knownBad)]
const name = process.argv[2] ?? ''
// Only listed names: `implementations['toString']` would find an inherited function.
const open = names.includes(name) ? implementations[name] ?? knownBad[name]?.open : undefined

if (!open) {
  console.error(`Choose one of: ${names.join(', ')}`)
  process.exitCode = 2
} else {
  try {
    const results = await runContract(open)
    for (const { name: caseName, failure } of results) {
      console.log(failure === undefined ? `pass  ${caseName}` : `FAIL  ${caseName}\n      ${failure.split('\n')[0]}`)
    }
    const failed = results.filter(({ failure }) => failure !== undefined).length
    console.log(`\n${name}: ${results.length - failed} passed, ${failed} failed`)
    process.exitCode = failed > 0 ? 1 : 0
  } catch (error) {
    console.error('Could not run the contract:', error)
    process.exitCode = 2
  }
}
