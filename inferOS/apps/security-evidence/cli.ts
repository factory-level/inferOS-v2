#!/usr/bin/env node
// Security evidence without a scanner, a schedule or the network. See inferOS/docs/security-evidence.md.
//   node inferOS/apps/security-evidence/cli.ts reports     how made-up static analysis reports are judged
//   node inferOS/apps/security-evidence/cli.ts timeline    how made-up evidence ages, fails and is repaired
//   node inferOS/apps/security-evidence/cli.ts read --input <folder> --policy <folder> --revision <commit>
//     [--head <commit>] --trigger <event> --run <url> --details <url>      judges reports that already exist
// Exits 0 for a pass, 1 for a violation or an unexpected step, 2 without a verdict. It approves nothing.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

try {
  const { z } = await import('zod')
  const { beginEvidence } = await import('../../infra/checkout/revision.ts')
  const { runReports, runTimeline, statusOf } = await import('./walkthrough.ts')
  const [command, ...rest] = process.argv.slice(2)

  if ((command === 'reports' || command === 'timeline') && rest.length === 0) {
    const finish = beginEvidence()
    const start = performance.now()
    const steps = command === 'reports' ? runReports() : runTimeline()
    console.log(JSON.stringify({
      source: 'synthetic', trigger: 'manual', owner: 'verification fixture', node: process.version,
      command: `node inferOS/apps/security-evidence/cli.ts ${command}`, elapsedMs: Math.round(performance.now() - start),
      ...finish(), steps,
    }, null, 2))
    process.exitCode = statusOf(steps)
  } else if (command === 'read') {
    const { evaluate, formatSummary } = await import('../../libs/static-analysis/report.ts')
    const { readReports } = await import('../../infra/static-analysis/reports.ts')
    const option = { type: 'string' } as const
    const { values } = parseArgs({
      args: rest,
      options: { input: option, policy: option, revision: option, head: option, trigger: option, run: option, details: option },
    })
    const commit = z.string().regex(/^[0-9a-f]{40}$/)
    const options = z.object({
      input: z.string(), policy: z.string(), revision: commit, head: commit.optional(), run: z.url(), details: z.url(),
      trigger: z.enum(['pull_request', 'push', 'schedule', 'workflow_dispatch']),
    }).parse(values)
    const pin: unknown = JSON.parse(readFileSync(join(import.meta.dirname, '../../upstream.json'), 'utf8'))
    const record = evaluate({
      ...readReports(options.input, options.policy),
      candidate: {
        revision: options.revision, headRevision: options.head ?? options.revision, baselineRevision: z.object({ commit }).parse(pin).commit,
      },
      trigger: options.trigger, now: new Date(),
      links: { run: options.run, codeScanning: options.details },
    })
    console.log(formatSummary(record))
    process.exitCode = record.exitCode
  } else throw new Error('usage: cli.ts reports | timeline | read --input … --policy … --revision … --trigger … --run … --details …')
} catch (error) {
  console.error(`could not run: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 2
}
