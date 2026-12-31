#!/usr/bin/env node

// Keeps instruction files short, free of copies and correctly linked (law 09):
//   node inferOS/tooling/instructions/check.ts [repository]
// Exits 0 for a pass, 1 for a violation, 2 if it could not run.

import { resolve } from 'node:path'
import { repositoryFiles } from './repository.ts'
import { checkInstructions } from './rules.ts'

try {
  const findings = checkInstructions(repositoryFiles(resolve(process.argv[2] ?? '.')))
  for (const { path, line, rule, message } of findings) console.error(`${path}:${line} ${rule}: ${message}`)
  console.log(findings.length === 0 ? 'Instructions: pass' : `Instructions: FAIL (${findings.length})`)
  process.exitCode = findings.length === 0 ? 0 : 1
} catch (error) {
  console.error('Instructions: could not run.', error instanceof Error ? error.message : error)
  process.exitCode = 2
}
