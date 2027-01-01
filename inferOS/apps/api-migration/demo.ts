// node inferOS/apps/api-migration/demo.ts
// Retires the made-up formatPrice in a throwaway project and shows each passing and failing step. Stops with
// an error if a step does not do what it should.

import assert from 'node:assert/strict'
import { createProject, golden } from '../../infra/api-migration/fixtures/project.ts'
import { runCommand } from './command.ts'

const MAIN = 'apps/receipt-fixture/main.ts'
const OLD_CALLER = "import { formatPrice } from '../libs/money-fixture/format-price.ts'\nexport const line = formatPrice(1250, 'EUR')\n"
const NEW_CALLER = "import { formatMoney } from '../libs/money-fixture/format-money.ts'\nexport const line = formatMoney({ cents: 1250, currency: 'EUR' })\n"

const started = performance.now()
const project = createProject(golden('before'))

function step(title: string, expected: number, command: string): void {
  console.log(`\n# ${title}`)
  const code = runCommand([command, '--project', project.root], (line) => console.log(line))
  console.log(`exit ${code}`)
  assert.equal(code, expected, title)
}

/** What a file exports, or undefined when Node cannot load it. */
function loads(path: string): string | undefined {
  try {
    return project.run(path)
  } catch {
    return undefined
  }
}

try {
  const before = project.run(MAIN)
  project.put('apps/value.ts', "import { formatPrice } from '../libs/money-fixture/format-price.ts'\nexport const show = formatPrice\n")
  step('A reference it cannot follow blocks the migration', 1, 'apply')
  project.put('apps/value.ts', 'export {}\n')
  step('The dry run', 0, 'plan')
  step('The migration', 0, 'apply')
  assert.equal(project.run(MAIN), before)
  console.log('The migrated callers return what they did before.')
  step('A second run changes nothing', 0, 'apply')

  project.put('apps/caller.ts', OLD_CALLER)
  step('The old call comes back', 1, 'check')
  assert.equal(loads('apps/caller.ts'), undefined)
  console.log('The old call does not run.')
  project.put('apps/caller.ts', NEW_CALLER)
  step('The caller is corrected', 0, 'check')
  assert.equal(loads('apps/caller.ts')?.trim(), '{"line":"EUR 12.50"}')
  console.log('The new call runs.')

  project.put('apps/caller.ts', 'export const line: number = formatMoney(\n')
  step('Code that does not type-check gives no verdict', 2, 'plan')
} finally {
  project.remove()
}
console.log(`\nEvery step did what it should, in ${((performance.now() - started) / 1000).toFixed(1)} s.`)
