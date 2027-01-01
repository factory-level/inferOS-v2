#!/usr/bin/env node
// node inferOS/apps/agent-evaluation/cli.ts [check|miss|unavailable] [--details]
import { parseArgs } from 'node:util'
import { beginEvidence } from '../../infra/checkout/revision.ts'

try {
  const started = performance.now()
  const { positionals: [mode = 'check', ...extra], values } = parseArgs({
    allowPositionals: true, options: { details: { type: 'boolean' } },
  })
  if (extra.length || !['check', 'miss', 'unavailable'].includes(mode)) throw new Error('invalid arguments')
  const finish = beginEvidence()
  const { evaluate } = await import('./evaluate.ts')
  const { guidesReachPolicy, replay } = await import('./replay.ts')
  if (!guidesReachPolicy()) throw new Error('missing policy route')
  const start = performance.now()
  const trials = replay(mode === 'miss')
  if (mode === 'unavailable') trials.pop()
  const report = evaluate(trials)
  const replayMs = Math.round(performance.now() - start)
  const { head, clean, sourceRevision } = finish()
  console.log(JSON.stringify({
    source: 'synthetic offline replay', clientRuns: 0, trigger: 'manual',
    comparison: mode === 'miss' ? 'one planted candidate mistake in identical scripts' : 'identical scripts',
    head, clean, sourceRevision, node: process.version, replayMs,
    command: `node inferOS/apps/agent-evaluation/cli.ts ${mode}${values.details ? ' --details' : ''}`,
    elapsedMs: Math.round(performance.now() - started),
    ...report, ...(values.details && report.status !== 'incomplete' && { trials }),
  }, null, 2))
  process.exitCode = { passed: 0, failed: 1, incomplete: 2 }[report.status]
} catch {
  console.error('Synthetic replay incomplete. Check the arguments, dependencies, Git revision and both guide paths.')
  process.exitCode = 2
}
