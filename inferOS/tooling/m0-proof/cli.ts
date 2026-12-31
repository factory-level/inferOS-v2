#!/usr/bin/env node
// The M0 exit test. See inferOS/docs/m0/README.md.
// Exits 0 if everything went as expected, 1 if something did not, 2 if there is no verdict.

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { clientNames } from '../agent-task/clients.ts'
import { checkoutRoot } from './checkout.ts'
import { CI_CASES, runCiCase } from './ci.ts'
import { deliver, judgeDelivery } from './deliver.ts'
import { LIVE_CASES, runLiveCase } from './live.ts'
import { LAWS, type Law } from './matrix.ts'
import { readRecords, saveRecord, type RunRecord } from './records.ts'
import { formatResults, REQUIRED } from './report.ts'
import { runCase, type Result } from './run-case.ts'
import { conclude, lawName, type Shown } from './show.ts'
import { createWorkspace, publishable, type Workspace } from './workspace.ts'

const USAGE = `usage: node inferOS/tooling/m0-proof/cli.ts <what>
  --list                        every case
  --law <1-12>|all              show a law accepting good code and catching bad code
  --case <id>                   one case        (add --full to see everything the tools print)
  live <claude|codex> [id]      cases that start a real client
  deliver <claude|codex>        have a client write the draft save   [--intervention <text>]
  verdict <claude|codex>        judge its saved diff, without a client
  ci <id>                       open a draft pull request, read CI's answer, close it
  report                        write inferOS/docs/m0/results.md from the recorded runs`

const say = (line: string) => console.log(line)

async function withWorkspace(work: (workspace: Workspace) => Promise<Result[]>): Promise<Result[]> {
  const workspace = await createWorkspace(say)
  const onSignal = () => {
    workspace.remove()
    process.exit(130)
  }
  process.once('SIGINT', onSignal).once('SIGTERM', onSignal)
  try {
    return await work(workspace)
  } finally {
    workspace.remove()
  }
}

function record(run: Omit<RunRecord, 'at'>): Result {
  saveRecord(run)
  return run.result
}

/** What this law also needs from a live client or from GitHub, as last recorded. */
function recordedElsewhere(law: Law): Shown[] {
  const records = readRecords()
  return REQUIRED.filter(({ key, issue }) => issue === law.issue && !law.cases.some(({ id }) => id === key))
    .map(({ key, title, command }) => {
      const latest = records.findLast((run) => run.key === key)
      return latest === undefined
        ? { title, result: 'unverified', observed: `not run yet; ${command.split('cli.ts ')[1] ?? ''}` }
        : { title, result: latest.result, observed: `at ${latest.commit.slice(0, 9)}` }
    })
}

function runLaws(laws: readonly Law[], showAll: boolean): Promise<Result[]> {
  return withWorkspace(async (workspace) => {
    const results: Result[] = []
    for (const law of laws) {
      say(`\nLAW ${law.number}: ${lawName(law)}  [${law.rule}, ${law.issue}]`)
      const here: Shown[] = []
      for (const item of law.cases) {
        const run = await runCase(law, item, workspace, say, showAll)
        here.push({ title: item.title, result: record(run), observed: run.observed })
      }
      const elsewhere = recordedElsewhere(law)
      for (const line of conclude(law, here, elsewhere).lines) say(line)
      results.push(...[...here, ...elsewhere].map(({ result }) => result))
    }
    return results
  })
}

function selectLaws(name: string): Law[] {
  const laws = LAWS.filter(({ number }) => name === 'all' || number === Number(name))
  if (laws.length === 0) throw new Error(`there is no law ${name}`)
  return laws
}

function runOne(id: string, showAll: boolean): Promise<Result[]> {
  const law = LAWS.find(({ cases }) => cases.some((item) => item.id === id))
  const item = law?.cases.find((candidate) => candidate.id === id)
  if (law === undefined || item === undefined) throw new Error(`there is no case ${id}; see --list`)
  return withWorkspace(async (workspace) => [record(await runCase(law, item, workspace, say, showAll))])
}

async function main(args: string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args, allowPositionals: true,
    options: {
      law: { type: 'string' }, case: { type: 'string' }, list: { type: 'boolean', default: false },
      full: { type: 'boolean', default: false }, intervention: { type: 'string', default: 'none' },
    },
  })
  const [command = '', ...names] = positionals
  if (values.list) {
    for (const { number, cases } of LAWS) {
      for (const item of cases) {
        say(`${String(number).padStart(2)}  ${item.id.padEnd(20)}${item.kind.padEnd(6)}${item.title}`)
      }
    }
    for (const { id, title } of LIVE_CASES) say(`live ${id}: ${title}`)
    for (const { id, title } of CI_CASES) say(`ci ${id}: ${title}`)
    return 0
  }
  if (command === 'report') {
    const path = join(checkoutRoot(process.cwd()), 'inferOS/docs/m0/results.md')
    writeFileSync(path, formatResults(readRecords()))
    say('Wrote inferOS/docs/m0/results.md')
    return 0
  }

  let results: Result[]
  if (values.law !== undefined) {
    results = await runLaws(selectLaws(values.law), values.full)
  } else if (values.case !== undefined) {
    results = await runOne(values.case, values.full)
  } else if (command === 'ci') {
    const item = CI_CASES.find(({ id }) => id === names[0])
    if (item === undefined) throw new Error(`choose one of: ${CI_CASES.map(({ id }) => id).join(', ')}`)
    results = await withWorkspace(async (workspace) => [record(await runCiCase(item, workspace, say))])
  } else {
    const client = clientNames.find((name) => name === names[0])
    if (client === undefined || !['live', 'deliver', 'verdict'].includes(command)) throw new Error(USAGE)
    results = await withWorkspace(async (workspace) => {
      if (command === 'deliver') return [record(await deliver(client, workspace, say, values.intervention))]
      if (command === 'verdict') return [record(await judgeDelivery(client, workspace, say))]
      const chosen = LIVE_CASES.filter(({ id }) => names[1] === undefined || id === names[1])
      if (chosen.length === 0) throw new Error(`choose one of: ${LIVE_CASES.map(({ id }) => id).join(', ')}`)
      const live: Result[] = []
      for (const item of chosen) live.push(record(await runLiveCase(item, client, workspace, say)))
      return live
    })
  }
  const count = (wanted: Result) => results.filter((result) => result === wanted).length
  if (values.law === 'all') {
    say(`\n${count('passed')} as expected, ${count('failed')} not, ${count('unverified')} unverified`)
  }
  return count('failed') > 0 ? 1 : count('unverified') > 0 ? 2 : 0
}

try {
  process.exitCode = await main(process.argv.slice(2))
} catch (error) {
  console.error(`Could not run: ${publishable(error instanceof Error ? error.message : String(error))}`)
  process.exitCode = 2
}
