#!/usr/bin/env node
// Shows that the pipeline works: a clean checkout passes, and each deliberate mistake in seeds.ts
// blocks and is named. Everything happens in a throwaway clone of the committed HEAD.
//   node inferOS/tooling/verify/prove.ts [--base <commit>] [--stage <id>]
// Mistakes are planted together and each is judged by its own stage, as if it were the only red one.
// Exits 0 if every case went as expected, 1 if one did not, 2 if something could not be shown.

import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { verify } from './command.ts'
import { EXIT, overallStatus } from './pipeline.ts'
import { stageEnvironment } from './process.ts'
import { formatMarkdown, formatStage } from './report.ts'
import { git, repositoryRoot, resolveBase } from './repository.ts'
import { PLANTED_SECRET, SEEDS, type Seed } from './seeds.ts'
import { STAGES } from './stages.ts'

const savedReport = z.object({ stages: z.array(z.object({ id: z.string(), status: z.string() })) })

const WAITING = new Set(STAGES.flatMap((stage) => ('waitingFor' in stage ? [stage.id] : [])))

function run(command: string, args: string[], cwd: string): Promise<{ code: number | null; output: string }> {
  const child = spawn(command, args, { cwd, env: stageEnvironment(), stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => { output += chunk })
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { output += chunk })
  return new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, output }))
  })
}

/** Checks out the committed HEAD of `root` at `clone`, with the packages the checks need. */
async function makeClone(root: string, clone: string): Promise<string> {
  git(root, 'clone', '--quiet', '--shared', '--no-checkout', root, clone)
  git(clone, 'checkout', '--quiet', '--detach', git(root, 'rev-parse', 'HEAD').trimEnd())
  const install = await run('pnpm', [
    'install', '--frozen-lockfile', '--prefer-offline', '--filter', 'cloudflare-os', '--filter', '@inferos/core...',
  ], clone)
  if (install.code !== 0) throw new Error(`pnpm install failed: ${install.output.slice(-500)}`)
  return clone
}

let unexpected = 0
let notShown = 0

function tell(good: boolean, text: string): void {
  if (!good) unexpected += 1
  console.log(`${good ? 'as expected ' : 'UNEXPECTED  '}${text}`)
}

/** Runs the real command on the clone as it is. */
async function proveClean(clone: string, base: string): Promise<void> {
  const file = join(clone, '..', 'report.json')
  const { code, output } = await run(
    process.execPath, ['inferOS/tooling/verify/cli.ts', 'full', '--base', base, '--report', file], clone)
  const json: unknown = JSON.parse(readFileSync(file, 'utf8'))
  const red = savedReport.parse(json).stages.filter(({ status }) => status !== 'passed')
  if (code === EXIT.incomplete && red.length > 0 && red.every(({ id }) => WAITING.has(id))) {
    notShown += 1
    console.log(`NOT SHOWN   no mistake: exit 2, because these checks do not exist yet: ${red.map(({ id }) => id).join(', ')}`)
    return
  }
  tell(code === EXIT.passed, `no mistake: exit ${code}`)
  if (code !== EXIT.passed) console.log(output)
}

/** Plants one round of mistakes and runs the stages that must catch them. */
async function proveRound(clone: string, base: string, seeds: readonly Seed[]): Promise<void> {
  for (const { plant } of seeds) plant(clone)
  const wanted = new Set(seeds.map(({ stage }) => stage))
  const report = await verify(clone, 'full', { base, stages: STAGES.filter(({ id }) => wanted.has(id)) })
  for (const { stage, mistake, expected, names } of seeds) {
    const result = report.stages.find(({ id }) => id === stage)
    if (result === undefined) {
      tell(false, `${mistake}: there is no ${stage} check`)
      continue
    }
    const alone = overallStatus([result])
    const finding = result.findings.find((line) => line.includes(names))
    tell(
      alone === expected && finding !== undefined,
      `${mistake}: exit ${EXIT[alone]}, ${stage}: ${finding ?? result.findings[0] ?? 'nothing reported'}`,
    )
  }
  const published = JSON.stringify(report) + formatMarkdown(report) + report.stages.map(formatStage).join('\n')
  if (wanted.has('secrets')) tell(!published.includes(PLANTED_SECRET), 'the reports leave out the planted secret')
  git(clone, 'reset', '--quiet', '--hard')
  git(clone, 'clean', '--quiet', '-fd')
}

async function main(): Promise<number> {
  const { values } = parseArgs({ options: { base: { type: 'string' }, stage: { type: 'string' } } })
  const root = repositoryRoot(process.cwd())
  const base = resolveBase(root, values.base)
  const seeds = SEEDS.filter(({ stage }) => values.stage === undefined || stage === values.stage)
  if (seeds.length === 0) throw new Error(`no planted mistake for "${values.stage}"`)
  if (git(root, 'status', '--porcelain') !== '') console.log('Note: uncommitted work is not part of this proof.')

  const scratch = mkdtempSync(join(tmpdir(), 'inferos-prove-'))
  try {
    // One check needs no clean run of all of them.
    const clean = values.stage === undefined
      ? makeClone(root, join(scratch, 'clean')).then((clone) => proveClean(clone, base))
      : undefined
    const planted = makeClone(root, join(scratch, 'planted')).then(async (clone) => {
      for (const round of [1, 2, 3]) {
        const together = seeds.filter((seed) => seed.round === round)
        if (together.length > 0) await proveRound(clone, base, together)
      }
    })
    // Both must have stopped before the folder goes, even if one threw.
    const failed = (await Promise.allSettled([clean, planted])).find(({ status }) => status === 'rejected')
    if (failed?.status === 'rejected') throw failed.reason
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  const unproven = STAGES.filter(({ id }) => !SEEDS.some(({ stage }) => stage === id)).map(({ id }) => id)
  if (values.stage === undefined && unproven.length > 0) {
    notShown += 1
    console.log(`NOT SHOWN   no planted mistake yet for: ${unproven.join(', ')}`)
  }
  if (unexpected > 0) console.log(`\n${unexpected} case(s) did not go as expected.`)
  else console.log(notShown > 0 ? '\nThe rest went as expected.' : '\nEvery case went as expected.')
  return unexpected > 0 ? EXIT.failed : notShown > 0 ? EXIT.incomplete : EXIT.passed
}

try {
  process.exitCode = await main()
} catch (error) {
  console.error('prove: could not run.', error instanceof Error ? error.message : error)
  process.exitCode = 2
}
