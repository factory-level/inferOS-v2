#!/usr/bin/env node
// node inferOS/tooling/protected-files/cli.ts --base <commit> [--head <commit>] [--approved] [--repository <path>]
// Without --head it checks the working tree. Exits 0 when clean or approved, 1 on a protected
// change, 2 when it could not run. It needs no installed packages.

try {
  const { parseArgs } = await import('node:util')
  const { runDiffCheck } = await import('./diff.ts')
  const { values } = parseArgs({
    options: {
      base: { type: 'string' },
      head: { type: 'string' },
      approved: { type: 'boolean', default: false },
      repository: { type: 'string', default: process.cwd() },
    },
  })
  // An empty value is a variable that was not set, not a request to check something else.
  if (!values.base || values.head === '') throw new Error('--base needs a commit, and so does --head when given')
  process.exitCode = runDiffCheck(
    values.repository, { base: values.base, head: values.head, approved: values.approved }, (line) => console.log(line))
} catch (error) {
  console.error('inferOS-workflow-03-import-fences: incomplete, the tool could not start')
  console.error(error)
  process.exitCode = 2
}
