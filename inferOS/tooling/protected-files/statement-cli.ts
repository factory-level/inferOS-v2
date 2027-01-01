#!/usr/bin/env node
// node inferOS/tooling/protected-files/statement-cli.ts --pull <number> --head <commit> --reason <text>
//   [--verdict approve-once|request-changes|reject] [--base origin/main] [--branch main]
// Prints the text a person signs to decide about a pull request. It approves nothing and signs
// nothing. Fetch first: the base has to be the current tip of the target branch.

import { parseArgs } from 'node:util'
import { describeMerge } from './approval.ts'
import { formatStatement, VERDICTS } from './signature.ts'

try {
  const { values } = parseArgs({
    options: {
      pull: { type: 'string', default: '' },
      head: { type: 'string', default: '' },
      reason: { type: 'string', default: '' },
      verdict: { type: 'string', default: 'approve-once' },
      base: { type: 'string', default: 'origin/main' },
      branch: { type: 'string', default: 'main' },
      github: { type: 'string', default: 'factory-level/inferOS-v2' },
    },
  })
  const verdict = VERDICTS.find((known) => known === values.verdict)
  if (verdict === undefined || !/^[1-9]\d*$/.test(values.pull) || values.head === '') throw new Error('give --pull, --head, --reason and a known --verdict')
  const scope = describeMerge(process.cwd(), {
    repository: values.github, pullRequest: Number(values.pull), baseBranch: values.branch, base: values.base, head: values.head,
  })
  console.error(`Read the change before you sign: git diff ${scope.base}...${scope.head}`)
  process.stdout.write(formatStatement({ verdict, scope, decidedAt: new Date().toISOString(), reason: values.reason }))
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 2
}
