import { expect, it, vi } from 'vitest'
import { runWalkthrough, walkthroughStatus } from './walkthrough.ts'

// It starts Git and the real catalog command several times, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 })

it('stops each planted problem, and continues the same operation once it is corrected', () => {
  const rows = runWalkthrough()
  expect(rows.map(({ step, outcome, evidence: { rules } }) => [step, outcome, rules.join(' ')])).toEqual([
    ['library already available', 'promoted', ''],
    ['dependency change without a decision', 'blocked', 'decision-required'],
    ['package missing from the SBOM', 'blocked', 'sbom-missing'],
    ['no provenance', 'unavailable', 'provenance-absent'],
    ['another artifact', 'blocked', 'sbom-artifact provenance-artifact decision-scope'],
    ['corrected', 'promoted', ''],
    ['repeated', 'already-promoted', ''],
    ['changed content, same operation', 'conflict', ''],
    ['vendored in a gadget, lockfile unchanged', 'blocked', 'library-review'],
    ['offline helper asks for location', 'blocked', 'library-review'],
    ['repeated after revocation', 'denied', 'base-stale library-blocked'],
    ['library removed', 'promoted', ''],
  ])
  expect(rows.map(({ evidence }) => evidence.operationId)).toEqual([
    'op-41', ...Array.from({ length: 7 }, () => 'op-42'), 'op-43', 'op-44', 'op-42', 'op-45',
  ])
  expect(rows.map(({ writes }) => writes)).toEqual([1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 3])
  expect(walkthroughStatus(rows)).toBe(0)
  const first = rows[0]
  if (!first) throw new Error('the demo did not start')
  expect(first.evidence.command).toBe('node inferOS/apps/dependency-evidence/cli.ts walkthrough')
  expect(walkthroughStatus([{ ...first, outcome: 'blocked' }])).toBe(1)
  expect(walkthroughStatus([{ ...first, outcome: 'unavailable' }])).toBe(2)
  expect(walkthroughStatus([])).toBe(2)
})
