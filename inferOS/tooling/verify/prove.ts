#!/usr/bin/env node
// Shows that the pipeline works: a clean checkout passes, and each deliberate mistake in seeds.ts
// blocks and is named. Everything happens in a throwaway clone of the committed HEAD.
//   node inferOS/tooling/verify/prove.ts [--base <commit>] [--stage <id>]
// Exits 0 if every case went as expected, 1 if one did not, 2 if it could not run.

import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { stageEnvironment } from './process.ts'
import { git, repositoryRoot, resolveBase } from './repository.ts'
import { PLANTED_SECRET, SEEDS } from './seeds.ts'

const savedReport = z.object({
  status: z.string(),
  stages: z.array(z.object({ id: z.string(), status: z.string(), findings: z.array(z.string()) })),
})

function run(command: string, args: string[], cwd: string): { code: number | null; output: string } {
  const { status, error, stdout, stderr } = spawnSync(command, args, {
    cwd, encoding: 'utf8', env: stageEnvironment(), maxBuffer: 64 * 1024 * 1024,
  })
  if (error) throw error
  return { code: status, output: stdout + stderr }
}

/** Runs every check in `clone`, as CI does. */
function runPipelineIn(clone: string, base: string) {
  const reportFile = join(clone, '..', 'report.json')
  const summaryFile = join(clone, '..', 'summary.md')
  rmSync(reportFile, { force: true })
  const { code, output } = run(process.execPath, [
    'inferOS/tooling/verify/cli.ts', 'full', '--base', base, '--report', reportFile, '--summary', summaryFile,
  ], clone)
  const text = readFileSync(reportFile, 'utf8')
  const json: unknown = JSON.parse(text)
  const everythingPublished = output + text + readFileSync(summaryFile, 'utf8')
  return { code, output, report: savedReport.parse(json), leaked: everythingPublished.includes(PLANTED_SECRET) }
}

function main(): number {
  const { values } = parseArgs({ options: { base: { type: 'string' }, stage: { type: 'string' } } })
  const root = repositoryRoot(process.cwd())
  const base = resolveBase(root, values.base)
  const seeds = SEEDS.filter(({ stage }) => values.stage === undefined || stage === values.stage)
  if (seeds.length === 0) throw new Error(`no planted mistake for "${values.stage}"`)
  if (git(root, 'status', '--porcelain') !== '') console.log('Note: uncommitted work is not part of this proof.')

  const scratch = mkdtempSync(join(tmpdir(), 'inferos-prove-'))
  let unexpected = 0
  const tell = (good: boolean, text: string) => {
    if (!good) unexpected += 1
    console.log(`${good ? 'as expected ' : 'UNEXPECTED  '}${text}`)
  }
  try {
    const clone = join(scratch, 'clone')
    git(root, 'clone', '--quiet', '--shared', '--no-checkout', root, clone)
    git(clone, 'checkout', '--quiet', '--detach', git(root, 'rev-parse', 'HEAD').trimEnd())
    const install = run('pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], clone)
    if (install.code !== 0) throw new Error(`pnpm install failed: ${install.output.slice(-500)}`)

    const clean = runPipelineIn(clone, base)
    tell(clean.code === 0, `no mistake: ${clean.report.status}, exit ${clean.code}`)
    if (clean.code !== 0) console.log(clean.output)

    for (const { stage, mistake, expected, names, plant } of seeds) {
      plant(clone)
      const { code, report, leaked } = runPipelineIn(clone, base)
      const result = report.stages.find(({ id }) => id === stage)
      const named = result?.findings.some((finding) => finding.includes(names)) ?? false
      tell(
        code !== 0 && result?.status === expected && named && !leaked,
        `${mistake}: exit ${code}, ${stage} ${result?.status ?? 'absent'}: ${result?.findings[0] ?? 'nothing reported'}`,
      )
      if (leaked) console.log('            the planted secret was published')
      git(clone, 'reset', '--quiet', '--hard')
      git(clone, 'clean', '--quiet', '-fd')
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  console.log(unexpected === 0 ? '\nEvery case went as expected.' : `\n${unexpected} case(s) did not.`)
  return unexpected === 0 ? 0 : 1
}

try {
  process.exitCode = main()
} catch (error) {
  console.error('prove: could not run.', error instanceof Error ? error.message : error)
  process.exitCode = 2
}
