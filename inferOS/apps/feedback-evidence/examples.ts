import ts from 'typescript6'
import { compareStageTimes } from '../../libs/feedback-timing/feedback-timing.ts'
import { compare, type Pair } from './compare.ts'
import { FAST, FULL, OFFLINE, type Outcome } from './stages.ts'
import { analyze, groups, type Series } from './timing.ts'

export const modes = ['positive', 'negative', 'corrected', 'incomplete'] as const
type Mode = typeof modes[number]
export const clock = Date.parse('2026-12-31T12:00:00Z')
const pass: Outcome = { id: 'types', status: 'passed', exitCode: 0 }
const encode = (text: string) => Buffer.from(text).toString('base64')

/** A real syntax diagnostic in memory. All pipeline results, times and receipts are examples. */
function parser(mode: Mode): Outcome {
  if (mode === 'incomplete') return { ...pass, status: 'incomplete', exitCode: null }
  const source = mode === 'negative' ? 'const heading = ;' : 'const heading = "draft";'
  const { diagnostics } = ts.transpileModule(source, {
    fileName: 'virtual/title.ts', reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ES2022 },
  })
  if (diagnostics?.some(issue => issue.code === 1109)) return { ...pass, status: 'failed', exitCode: 1 }
  if (mode === 'negative' || !diagnostics || diagnostics.length) throw new Error('unexpected parser result')
  return pass
}

export function pair(types: Outcome = pass): Pair {
  const pins = { commit: '1'.repeat(40), upstream: '2'.repeat(40),
    lockfile: '3'.repeat(64), acceptedAdvisories: '4'.repeat(64) }
  const inputs = { ...pins, tree: '5'.repeat(40), base: '6'.repeat(40), platform: 'example-x64',
    node: '24.19.0', pnpm: '11.17.0', vitePlus: '1.0.0', typescript: '7.0.2', wrangler: '4.0.0', gitleaks: '8.0.0',
    modelRevision: '7'.repeat(40), modelFiles: '8'.repeat(64), indexModelRevision: '7'.repeat(40),
    indexVersion: 1, indexEntries: 10, indexContent: '9'.repeat(64) }
  const releaseId = 'sample'
  const capture = (offset: number): Pair['a']['cold'] => ({
    stages: OFFLINE.map(id => ({ ...(id === 'types' ? types : pass), id, networkAttempts: 0,
      milliseconds: id === 'types' ? (types.status === 'failed' ? 8000 : 2000) : offset + 10 })),
    files: [
      { path: 'manifest.json', base64: encode(JSON.stringify({ commit: pins.commit, releaseId,
        wranglerVersion: inputs.wrangler, createdAt: new Date(clock - offset).toISOString() })) },
      { path: 'heading.js', base64: encode('const heading = "draft"') },
    ],
  })
  const cold = { input: 'a'.repeat(64), key: 'b'.repeat(64), hit: false }
  const record = (slot: 'a' | 'b', offset: number): Pair['a'] => ({
    slot, run: '30000000-0000-4000-8000-00000000000' + offset, inputs: { ...inputs },
    cleanBefore: true, cleanAfter: true, networkBlocked: true,
    cold: capture(offset), warm: capture(offset - 1),
    probe: { cold: { ...cold }, warm: { ...cold, hit: true }, unchanged: { ...cold, hit: true },
      changed: { input: 'c'.repeat(64), key: 'd'.repeat(64), hit: false }, networkAttempts: 0 },
  })
  return { profile: { inputs, releaseId, files: ['manifest.json', 'heading.js'] },
    a: record('a', 4), b: record('b', 2),
    advisory: { pins, checkedAt: new Date(clock - (types.status === 'incomplete' ? 86_400_000 : 1000)).toISOString(),
      result: { ...pass, id: 'dependencies', milliseconds: 1200 } } }
}

export function exampleSeries(types: Outcome = pass): Series[] {
  return groups.map(group => {
    const full = group.scenario === 'full'
    const first = full ? 60000 : group.cache === 'miss' ? 12000 : 10000
    const results = (full ? FULL : FAST).map(id => id === 'types' ? types : { ...pass, id })
    return { ...group, setupMs: 30000,
      budget: full ? { median: 300000, p95: 300000, agreed: false } : { median: 15000, p95: 25000, agreed: false },
      samples: Array.from({ length: 20 }, (_, index) => ({
        milliseconds: first + index + (group.client === 'claude' ? 100 : 0) + (types.status === 'failed' ? 6000 : 0),
        attempt: index + 1, cleanStart: true, batches: [{ permission: full ? 'no-edit' : 'allowed',
          tool: full ? 'no-edit' : group.scenario === 'shell' ? 'shell' : 'edit',
          changedFiles: full ? [] : group.scenario === 'refactor' ? ['title', 'display', 'edit', 'export'] : ['title'],
          verifierExit: types.exitCode ?? 2, results: structuredClone(results) }],
      })) }
  })
}

export function demonstrate(mode: Mode) {
  const types = parser(mode)
  const records = pair(types)
  const times = (record: Pair) => new Map(record.a.cold.stages
    .filter(stage => stage.status !== 'incomplete').map(stage => [stage.id, stage.milliseconds]))
  const feedback = types.status === 'passed' ? undefined : {
    rule: 'inferOS-workflow-10-strict-types', location: 'virtual/title.ts:1',
    expected: 'An expression follows the assignment.',
    observed: types.status === 'failed' ? 'TS1109 expression expected' : 'parser unavailable in this example',
    codeFailure: types.status === 'failed', reproduce: 'node inferOS/apps/feedback-evidence/cli.ts ' + mode,
  }
  return { ...compare(records, clock), feedback, fast: FAST, full: FULL,
    stageChange: compareStageTimes(times(pair()), times(records), { factor: 1.5, milliseconds: 1000 }),
    advisoryTimings: analyze(exampleSeries(types)) }
}
