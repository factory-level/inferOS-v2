// node inferOS/tooling/acceptance/cli.ts [implementation]
// Tests the critical requirements on every real implementation, or on the one named.
// Exits 0 when all hold, 1 when one is violated, 2 when it could not run.
import { join } from 'node:path'

const LAW = 'inferOS-workflow-08-acceptance-tests'

try {
  // Imported here so that a missing package or a syntax error exits with 2, not 1.
  const { implementations, knownBad } = await import('../deep-interfaces/subjects.ts')
  const { checkRequirements, readRequirements } = await import('./check.ts')
  const { saveDraftTests } = await import('./save-draft.ts')

  const broken = Object.entries(knownBad).map(([name, { open }]) => [name, open] as const)
  const known = new Map([...Object.entries(implementations), ...broken])
  const chosen = process.argv[2]
  const names = chosen === undefined ? Object.keys(implementations) : [chosen]
  if (names.length === 0) throw new Error('there is no implementation to test')

  const requirements = readRequirements(join(import.meta.dirname, '../../docs/requirements/save-draft.json'))
  let violations = 0
  for (const name of names) {
    const open = known.get(name)
    if (open === undefined) throw new Error(`choose one of: ${[...known.keys()].join(', ')}`)
    for (const { id, statement, failure } of await checkRequirements(requirements, saveDraftTests, open)) {
      if (failure !== undefined) violations += 1
      console.log(failure === undefined
        ? `pass  ${id} on ${name}: ${statement}`
        : `FAIL  ${id} on ${name}: ${statement} Reason: ${failure.replaceAll('\n', ' ')}`)
    }
  }
  console.log(`${LAW}: ${requirements.length} requirements tested on ${names.join(' and ')}, ${violations} violated`)
  process.exitCode = violations > 0 ? 1 : 0
} catch (error) {
  console.error(`${LAW}: could not run: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 2
}
