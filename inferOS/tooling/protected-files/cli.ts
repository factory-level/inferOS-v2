#!/usr/bin/env node
// node inferOS/tooling/protected-files/cli.ts --base <commit> [--head <commit>] [--repository <path>]
// node inferOS/tooling/protected-files/cli.ts --event <file>     in CI, with a pull_request event
// Add --evidence <folder> to decide by a signed approval and not by the label.
// Without --head it checks the working tree. Exits 0 when clean or approved, 1 on a protected
// change, 2 when it could not run. It needs no installed packages.

try {
  const { readFileSync } = await import('node:fs')
  const { parseArgs } = await import('node:util')
  const { runDiffCheck } = await import('./diff.ts')
  const { rangeFromEvent } = await import('./event.ts')
  const { readEvidence } = await import('./approval.ts')
  const { values: { base, head, event, evidence, repository } } = parseArgs({
    options: {
      base: { type: 'string' },
      head: { type: 'string' },
      event: { type: 'string' },
      evidence: { type: 'string' },
      repository: { type: 'string', default: process.cwd() },
    },
  })
  // An empty value is a variable that was not set, not a request to check something else.
  if (event === undefined ? !base || head === '' : base !== undefined || head !== undefined) {
    throw new Error('give either --event, or --base with an optional --head')
  }
  if (evidence === '' || (evidence !== undefined && event === undefined)) throw new Error('--evidence needs a folder and --event')
  const range = event === undefined ? { base: base ?? '', head } : rangeFromEvent(JSON.parse(readFileSync(event, 'utf8')))
  const print = (line: string) => console.log(line)
  if (evidence === undefined) {
    process.exitCode = runDiffCheck(repository, range, print)
  } else {
    const { base: tip, head: reviewed, decide } = readEvidence(repository, evidence, range.head)
    process.exitCode = runDiffCheck(repository, { base: tip, head: reviewed }, print, decide)
  }
} catch (error) {
  console.error('inferOS-workflow-03-import-fences: incomplete, the tool could not start')
  console.error(error)
  process.exitCode = 2
}
