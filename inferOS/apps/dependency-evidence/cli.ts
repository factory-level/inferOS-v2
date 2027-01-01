// node inferOS/apps/dependency-evidence/cli.ts delta [base] [head] [baseInstall] [headInstall]
// node inferOS/apps/dependency-evidence/cli.ts walkthrough           the made-up build of draft D-17
// Exits 0 when there is nothing to review, 1 when a person has to review something, 2 when it could not run.
// This informs a reviewer. It is not a required check and approves nothing.
import { digestOfChanges } from '../../infra/dependency-evidence/gate.ts'
import { compareRevisions, readRevision } from '../../infra/dependency-evidence/repository.ts'
import { runWalkthrough, walkthroughStatus } from './walkthrough.ts'

function showDelta(baseRef: string, headRef: string, baseInstall = '.', headInstall = '.'): number {
  const delta = compareRevisions(readRevision('.', baseRef, baseInstall), readRevision('.', headRef, headInstall))
  console.log(JSON.stringify({
    ...delta, changesSha256: digestOfChanges(delta.changes),
    notInspected: ['vendored code', 'advisories: run the dependencies check'],
  }, null, 2))
  return delta.result === 'incomplete' ? 2 : delta.result === 'review' ? 1 : 0
}

function showWalkthrough(): number {
  const rows = runWalkthrough()
  for (const { evidence, ...step } of rows) console.log(JSON.stringify({ ...step, ...evidence }))
  return walkthroughStatus(rows)
}

try {
  const [command, base = 'origin/main', head = 'HEAD', baseInstall, headInstall, ...rest] = process.argv.slice(2)
  if (command === 'delta' && rest.length === 0) process.exitCode = showDelta(base, head, baseInstall, headInstall)
  else if (command === 'walkthrough' && process.argv.length === 3) process.exitCode = showWalkthrough()
  else throw new Error('usage: cli.ts delta [base] [head] [baseInstall] [headInstall] | walkthrough')
} catch (error) {
  console.error(`could not run: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 2
}
