// node inferOS/tooling/critical-domains/cli.ts
// Is every domain classified, and is each critical one fully registered? Lists them all.
// Exits 0 when it is, 1 when something is missing, 2 when it could not run.
import { join } from 'node:path'

const LAW = 'inferOS-workflow-08-acceptance-tests'

try {
  // Imported here so that a missing package or a syntax error exits with 2, not 1.
  const { findGaps } = await import('./inventory.ts')
  const { implementationNames, isCritical, REGISTRY } = await import('./registry.ts')

  const gaps = await findGaps(join(import.meta.dirname, '../..'), REGISTRY)
  for (const gap of gaps) console.log(`inferOS/${gap}`)
  for (const entry of REGISTRY) {
    if (!isCritical(entry)) {
      console.log(`note: ${entry.domain}: supporting. ${entry.reason}`)
      continue
    }
    const { acceptanceIds, contractCases, knownBad, regressions } = await entry.load()
    console.log(`note: ${entry.domain}: critical, on ${implementationNames(entry).join(' and ')}. `
      + `${acceptanceIds.length} requirements, ${contractCases.length} contract cases, ${knownBad.length} broken implementations, `
      + `${regressions.length} regressions, ${entry.mutate.length} files under mutation, ${entry.notMutated.length} left out.`)
  }
  console.log(`${LAW}: ${REGISTRY.length} domains checked, ${gaps.length} violations`)
  process.exitCode = gaps.length > 0 ? 1 : 0
} catch (error) {
  console.error(`${LAW}: could not run: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 2
}
