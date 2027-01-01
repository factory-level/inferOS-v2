#!/usr/bin/env node
import { beginEvidence } from '../../infra/checkout/revision.ts'
import type { Scene } from './rehearsal.ts'

try {
  const start = performance.now()
  const finish = beginEvidence()
  const { plans } = await import('./freshness.ts')
  const { finding, frame } = await import('./rehearsal.ts')
  const steps = ['missed', 'failed', 'handoff', 'retry', 'late', 'corrected'] as const satisfies readonly Scene[]
  const [name = 'timeline', ...extra] = process.argv.slice(2)
  const mode = (['check', 'inactive', 'timeline', ...steps] as const).find((scene) => scene === name)
  if (!mode || extra.length) throw new Error('unknown rehearsal')
  const result = frame(mode === 'timeline' ? 'corrected' : mode)
  const timeline = mode === 'timeline' ? steps.map((step) => {
    const { scene, now, decision, rows, exception, candidate } = frame(step)
    const load = rows.find((row) => row.suite === 'FAC-552')
    return { scene, now, revision: candidate.revision, owner: load?.owner, load: load?.status, exception, decision }
  }) : undefined
  const { head, clean, sourceRevision } = finish()
  console.log(JSON.stringify({
    source: 'synthetic UTC rehearsal', trigger: 'manual', liveSchedules: 'inactive', owner: 'verification fixture',
    head, clean, sourceRevision, node: process.version,
    command: `node inferOS/apps/evidence-freshness/cli.ts ${mode}`, elapsedMs: Math.round(performance.now() - start),
    timeline, proposedDailyUTC: plans, freshnessHours: 24, finding, ...result,
  }, null, 2))
  process.exitCode = { ready: 0, paused: 1, review: 1, incomplete: 2 }[result.decision]
} catch {
  console.error('Rehearsal incomplete. Check the scene, repository revision and local application files.')
  process.exitCode = 2
}
