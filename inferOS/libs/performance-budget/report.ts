import type { Judgement, Row, Verdict } from './judge.ts'
import type { RunRecord } from './record.ts'

const DECISION: Record<Verdict, string> = {
  passed: 'PASSED', failed: 'FAILED', inconclusive: 'INCONCLUSIVE, which is not a pass',
}
const RESUME: Record<Verdict, string> = {
  passed: 'continue with the next step of the change. Look at any advisory row first.',
  failed: 'fix what blocks, then rerun the same command on the new revision.',
  inconclusive: 'remove the named cause, then rerun the same command on the same revision.',
}

/** A Markdown comparison of local records. The fixtures omit user names, private paths and draft contents. */
export function formatJudgement({ verdict, rows, broken }: Judgement, candidate: RunRecord, baseline: RunRecord | undefined): string {
  const label = candidate.evidence === 'simulated' ? ' (simulated, says nothing about a real machine)' : ''
  return [
    `Baseline: ${baseline ? nameRevision(baseline) : 'none'}`,
    `Candidate: ${nameRevision(candidate)}`,
    `Owner: ${candidate.owner}`,
    `Trigger: ${candidate.trigger}`,
    `Command: ${candidate.command}`,
    `Elapsed: ${Math.round(candidate.elapsedMs)} ms`,
    `Evidence: ${candidate.evidence}. Machine isolation declared: ${candidate.conditions.isolated}.`,
    `Workload: ${candidate.workload.name} v${candidate.workload.version} ${JSON.stringify(candidate.workload.settings)}`,
    `Machine: ${JSON.stringify(candidate.machine)}`,
    ...(candidate.reason ? [`Incomplete: ${candidate.reason}`] : []),
    '',
    '| Operation | Baseline attempts | Candidate attempts |',
    '|---|---|---|',
    ...candidate.operations.map(({ operation, attempts }) =>
      `| ${operation} | ${baseline?.operations.find((item) => item.operation === operation)?.attempts ?? '–'} | ${attempts} |`),
    ...observations(candidate, baseline, broken),
    '',
    '| Operation | Metric | Baseline | Candidate | Difference | Limit | Allowed change | Result |',
    '|---|---|---|---|---|---|---|---|',
    ...rows.map(formatRow),
    '',
    ...broken.map((promise) => `BROKEN ${promise}`),
    `Decision: ${DECISION[verdict]}${label}`,
    `Resume: ${RESUME[verdict]}`,
  ].join('\n')
}

const nameRevision = ({ revision: { commit, clean } }: RunRecord): string =>
  `${commit}${clean ? '' : ' with uncommitted changes'}`

/** Descriptive values for the two tiny fixtures. No timings from a shared machine decide a gate. */
function observations({ workload, operations, reason }: RunRecord, baseline: RunRecord | undefined, broken: string[]): string[] {
  if (workload.name === 'screen-bundle') return changedModules(operations, baseline?.operations)
  if (workload.name === 'local-model' && operations.length > 0) {
    return [
      '', '| Request | Output tokens, min–max | Recovery request ms |', '|---|---|---|',
      ...operations.flatMap(({ operation, metrics }) => {
        const tokens = metrics['outputTokens']?.flat()
        const recovered = operation === 'recovery' ? metrics['endToEndMs']?.[0]?.[0] : undefined
        return tokens?.length ? [`| ${operation} | ${Math.min(...tokens)}–${Math.max(...tokens)} | ${recovered?.toFixed(3) ?? '–'} |`] : []
      }),
    ]
  }
  if (workload.name !== 'draft-load') return []
  const recovery = operations.filter(({ operation }) => operation.endsWith('/recovery'))
  const expected = String(workload.settings['stores']).split(', ').length
  const drained = recovery.every(({ metrics }) => metrics['recoveryDrainMs']?.[0]?.[0] !== undefined)
  const failed = recovery.some(({ operation }) => broken.some((message) => message.startsWith(`${operation}:`)))
  const status = failed ? 'failed' : reason || expected !== recovery.length || !drained ? 'incomplete' : 'drained'
  return [
    '', `Recovery batch: ${status}. Phase observations only, with no timing verdict.`, '',
    '| Phase | Save attempts | Requested edits | Confirmed | Committed | Lost answers | Max waiting | Edits/s | CPU ms | RSS growth MiB | Peak MiB | Elapsed ms | Recovery ms |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...operations.map(({ operation, attempts, metrics }) => {
      const keys = ['requested', 'confirmed', 'committed', 'lostAnswers', 'tasksWaiting', 'tasksPerSecond', 'cpuMs', 'growthMiB',
        'peakMemoryMiB', 'durationMs', 'recoveryDrainMs']
      const samples = keys.map((key) => {
        const values = metrics[key]?.flat()
        return values?.length ? Number(Math.max(...values).toFixed(3)) : '–'
      })
      return `| ${[operation, attempts, ...samples].join(' | ')} |`
    }),
  ]
}

/** Names the modules behind a change in size. Without a baseline, lists them all. */
function changedModules(candidate: RunRecord['operations'], baseline: RunRecord['operations'] = []): string[] {
  const sizes = (operations: RunRecord['operations']) => new Map(operations.flatMap(({ operation, metrics }) =>
    (operation.startsWith('module ') ? [[operation.slice('module '.length), metrics['renderedBytes']?.[0]?.[0] ?? 0] as const] : [])))
  const [now, before] = [sizes(candidate), sizes(baseline)]
  const changes = [...new Set([...now.keys(), ...before.keys()])]
    .map((path) => ({ path, from: before.get(path) ?? 0, to: now.get(path) ?? 0 })).filter(({ from, to }) => from !== to)
    .toSorted((a, b) => Math.abs(b.to - b.from) - Math.abs(a.to - a.from))
  return ['', '| Changed module | Baseline bytes | Candidate bytes, before minifying |', '|---|---|---|',
    ...changes.map(({ path, from, to }) => `| ${path} | ${from} | ${to} |`), ...(changes.length === 0 ? ['| none | – | – |'] : [])]
}

function formatRow(row: Row): string {
  const { operation, metric, statistic, unit, baseline, candidate, difference, limit, allowedChange, better, gate, status, reason } = row
  const value = (amount: number | null) => (amount === null ? '–' : `${Number(amount.toFixed(3))}${unit && ` ${unit}`}`)
  const sign = better === 'lower' ? '+' : '-'
  const result = {
    within: 'within', over: gate === 'blocking' ? 'OVER, blocks' : `OVER, ${gate}`, inconclusive: `inconclusive: ${reason}`,
  }[status]
  const change = difference !== null && difference > 0 ? `+${value(difference)}` : value(difference)
  const allowed = `${sign}${allowedChange.value}${allowedChange.by === 'percent' ? '%' : unit && ` ${unit}`}${allowedChange.proposed ? ' proposed' : ''}`
  return `| ${[operation, `${metric} ${statistic}`, value(baseline), value(candidate), change,
    `${better === 'lower' ? '≤' : '≥'} ${value(limit)} ${row.absoluteGate}`, allowed, result].join(' | ')} |`
}
