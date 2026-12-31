#!/usr/bin/env node
// The M0 exit test. See inferOS/docs/m0/README.md.
// Exits 0 if everything went as expected, 1 if something did not, 2 if there is no verdict.

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { clientNames } from '../agent-task/clients.ts'
import { repositoryRoot } from '../verify/repository.ts'
import { CI_CASES, runCiCase } from './ci.ts'
import { deliver, judgeDelivery } from './deliver.ts'
import { LIVE_CASES, runLiveCase } from './live.ts'
import { LAWS, type Law } from './matrix.ts'
import { readRecords, saveRecord, type RunRecord } from './records.ts'
import { formatResults } from './report.ts'
import { runCase, type Result } from './run-case.ts'
import { createWorkspace, publishable, type Workspace } from './workspace.ts'

const USAGE = `usage: node inferOS/tooling/m0-proof/cli.ts <command>
  list                          every case
  law <1-12>... | law all       show laws accepting good code and catching bad code
  case <id>...                  single cases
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

function runLaws(laws: readonly Law[]): Promise<Result[]> {
  return withWorkspace(async (workspace) => {
    const results: Result[] = []
    for (const law of laws) {
      say(`\n=== Law ${law.number}: ${law.rule} (${law.issue})`)
      for (const item of law.cases) results.push(record(await runCase(law, item, workspace, say)))
    }
    return results
  })
}

function select(command: string, names: readonly string[]): Law[] {
  if (names.length === 0) throw new Error(USAGE)
  if (command === 'law') {
    if (names[0] === 'all') return [...LAWS]
    return names.map((name) => {
      const law = LAWS.find(({ number }) => String(number) === name)
      if (law === undefined) throw new Error(`there is no law ${name}`)
      return law
    })
  }
  return names.map((name) => {
    const law = LAWS.find(({ cases }) => cases.some(({ id }) => id === name))
    if (law === undefined) throw new Error(`there is no case ${name}; see "list"`)
    return { ...law, cases: law.cases.filter(({ id }) => id === name) }
  })
}

async function main(args: string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args, allowPositionals: true, options: { intervention: { type: 'string', default: 'none' } },
  })
  const [command = '', ...names] = positionals
  if (command === 'list') {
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
    const path = join(repositoryRoot(process.cwd()), 'inferOS/docs/m0/results.md')
    writeFileSync(path, formatResults(readRecords()))
    say('Wrote inferOS/docs/m0/results.md')
    return 0
  }

  let results: Result[]
  if (command === 'law' || command === 'case') {
    results = await runLaws(select(command, names))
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
  say(`\n${count('passed')} as expected, ${count('failed')} not, ${count('unverified')} unverified`)
  return count('failed') > 0 ? 1 : count('unverified') > 0 ? 2 : 0
}

try {
  process.exitCode = await main(process.argv.slice(2))
} catch (error) {
  console.error(`Could not run: ${publishable(error instanceof Error ? error.message : String(error))}`)
  process.exitCode = 2
}
