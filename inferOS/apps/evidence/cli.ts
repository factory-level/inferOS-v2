#!/usr/bin/env node
// Collects evidence for one M0.1 candidate. See inferOS/docs/release-proof/README.md.
// Exits 0 if every required item passes, 1 if one fails, 2 if something is still pending or could not run.

import { appendFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { resultOf } from '../../libs/evidence/index.ts'
import { CASES } from './cases.ts'
import { createCheckout, identify, objectId } from './checkout.ts'
import { FILES, readEvidence } from './files.ts'
import { COMMAND, renderMatrix } from './report.ts'
import { runCase } from './run.ts'

const USAGE = `usage:
  ${COMMAND} list
  ${COMMAND} run --candidate <commit> --base <commit> [--only <id>,<id>]
  ${COMMAND} report [--candidate <commit> --base <commit>]

"run" uses a throwaway checkout of the candidate. --only takes items such as L05 or cases such as L05-contract.
It starts no coding client and installs nothing. "report" judges the candidate it was last given.`

const EXIT = { pass: 0, fail: 1, pending: 2 } as const

async function run(candidate: string, base: string, only: string | undefined): Promise<number> {
  const root = process.cwd()
  const commit = objectId(root, `${candidate}^{commit}`)
  const details = { base: objectId(root, `${base}^{commit}`), identity: identify(root, commit) }
  const wanted = only?.split(',')
  const unknown = wanted?.filter((name) => !CASES.some(({ id, claim }) => id === name || claim === name)) ?? []
  if (unknown.length > 0) throw new Error(`there is no ${unknown.join(', ')}; see "list"`)
  const cases = CASES.filter(({ id, claim }) => wanted === undefined || wanted.includes(id) || wanted.includes(claim))

  const checkout = createCheckout(root, commit)
  const stop = () => {
    checkout.remove()
    process.exit(130)
  }
  process.once('SIGINT', stop).once('SIGTERM', stop)
  let open = 0
  try {
    for (const item of cases) {
      for (const record of await runCase(item, checkout, details)) {
        appendFileSync(FILES.runs, `${JSON.stringify(record)}\n`)
        const result = resultOf(record)
        if (result !== 'passed') open += 1
        console.log(`${result.padEnd(11)}${record.case.padEnd(28)}${record.seconds.toFixed(1).padStart(6)} s  ${result === 'passed' ? '' : `${record.exit ?? 'no'} exit; ${record.missing.join(', ') || record.observed}`}`)
      }
    }
  } finally {
    checkout.remove()
  }
  return open === 0 ? 0 : 2
}

async function main(args: string[]): Promise<number> {
  const { values, positionals: [command, ...rest] } = parseArgs({
    args, allowPositionals: true,
    options: { candidate: { type: 'string' }, base: { type: 'string' }, only: { type: 'string' } },
  })
  if (rest.length > 0) throw new Error(USAGE)
  if (command === 'list') {
    for (const { id, kind, title } of CASES) console.log(`${id.padEnd(20)}${kind.padEnd(13)}${title}`)
    return 0
  }
  if (command === 'run' && values.candidate !== undefined && values.base !== undefined) {
    return run(values.candidate, values.base, values.only)
  }
  if (command !== 'report') throw new Error(USAGE)
  if (values.candidate !== undefined && values.base !== undefined) {
    const identity = identify(process.cwd(), objectId(process.cwd(), `${values.candidate}^{commit}`))
    const chosen = { base: objectId(process.cwd(), `${values.base}^{commit}`), ...identity }
    writeFileSync(FILES.candidate, `${JSON.stringify(chosen, undefined, 2)}\n`)
  }
  const { verdict, text } = renderMatrix(readEvidence())
  writeFileSync(FILES.matrix, text)
  console.log(`Candidate verdict: ${verdict}. Wrote inferOS/docs/release-proof/matrix.md`)
  return EXIT[verdict]
}

try {
  process.exitCode = await main(process.argv.slice(2))
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 2
}
