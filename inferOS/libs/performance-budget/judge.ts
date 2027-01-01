/** Compares runs with a budget. It reads no clock, file or machine, so the same records always get the same answer. */
import type { Budget, Facts, OperationRecord, Rule, RunRecord, Statistic } from './record.ts'

export type Verdict = 'passed' | 'failed' | 'inconclusive'

export interface Row extends Pick<Rule, 'metric' | 'statistic' | 'unit' | 'limit' | 'allowedChange' | 'better' | 'gate'> {
  operation: string
  /** The absolute policy still applies when only a proposed relative change is exceeded. */
  absoluteGate: Rule['gate']
  /** Null when there are too few samples to state it, or none. */
  baseline: number | null
  candidate: number | null
  difference: number | null
  status: 'within' | 'over' | 'inconclusive'
  /** Why it is inconclusive. Empty otherwise. */
  reason: string
}

export interface Judgement {
  verdict: Verdict
  rows: Row[]
  broken: string[]
}

export interface Question {
  budget: Budget
  candidate: RunRecord
  baseline: RunRecord | undefined
  /** `counts` is the short check: it judges only what depends on the code, and needs no baseline. */
  scope: 'counts' | 'all'
}

export function judge({ budget, candidate, baseline, scope }: Question): Judgement {
  const { name, version } = budget.workload
  if (candidate.workload.name !== name || candidate.workload.version !== version) {
    throw new Error(`the budget is for ${name} v${version}, the run is ${candidate.workload.name} v${candidate.workload.version}`)
  }
  const rows = budget.rules
    .filter(({ depends }) => scope === 'all' || depends === 'code')
    .flatMap((rule) => rule.operations.map((operation) => judgeRow({ budget, candidate, baseline, scope }, rule, operation)))
  if (rows.length === 0) throw new Error('the budget has no rule to judge')
  const broken = failures(candidate)
  const failed = broken.length > 0 || rows.some(({ status, gate }) => status === 'over' && gate === 'blocking')
  const open = candidate.reason !== null || rows.some(({ status }) => status === 'inconclusive')
  return { verdict: failed ? 'failed' : open ? 'inconclusive' : 'passed', rows, broken }
}

function judgeRow(question: Question, rule: Rule, operation: string): Row {
  const { budget, scope } = question
  const needed = budget.minimumSamples[rule.statistic]
  const candidate = valuesOf(question.candidate, operation, rule.metric)
  const baseline = question.baseline && valuesOf(question.baseline, operation, rule.metric)
  const now = statisticOf(candidate, rule.statistic, needed)
  const before = baseline ? statisticOf(baseline, rule.statistic, needed) : null
  const { metric, statistic, unit, limit, allowedChange, better, gate } = rule
  const row = {
    operation, metric, statistic, unit, limit, allowedChange, better, gate, absoluteGate: gate,
    baseline: before, candidate: now, difference: now === null || before === null ? null : now - before,
  }
  const beyondLimit = now !== null && isWorse(rule, now, limit)
  // A blocking count still fails. A proposal cannot hide missing evidence.
  if (rule.depends === 'code' && gate === 'blocking' && beyondLimit) return { ...row, status: 'over', reason: '' }

  const reason = incomplete(question.candidate, 'candidate')
    ?? (scope === 'all' ? incomparable(question) : undefined)
    ?? shortage(candidate, needed, 'candidate')
    ?? (scope === 'all' && baseline ? shortage(baseline, needed, 'baseline') : undefined)
    ?? missingSamples(question.candidate, operation, metric, candidate, 'candidate')
    ?? (scope === 'all' && question.baseline && baseline ? missingSamples(question.baseline, operation, metric, baseline, 'baseline') : undefined)
    ?? (rule.depends === 'machine' ? disturbance(question, [candidate, baseline ?? []]) : undefined)
  if (reason !== undefined) return { ...row, status: 'inconclusive', reason }
  const regressed = now !== null && before !== null && scope === 'all' && isWorse(rule, now, allowedFrom(rule, before))
  const applied = regressed && !beyondLimit && allowedChange.proposed ? 'proposed' : gate
  return { ...row, gate: applied, status: beyondLimit || regressed ? 'over' : 'within', reason: '' }
}

const isWorse = ({ better }: Rule, value: number, bound: number): boolean => (better === 'lower' ? value > bound : value < bound)

function allowedFrom({ better, allowedChange: { by, value } }: Rule, baseline: number): number {
  const change = by === 'amount' ? value : (baseline * value) / 100
  return better === 'lower' ? baseline + change : baseline - change
}

const valuesOf = ({ operations }: RunRecord, operation: string, metric: string): OperationRecord['metrics'][string] =>
  operations.find((each) => each.operation === operation)?.metrics[metric] ?? []

const PERCENT: Record<Statistic, number> = { max: 100, median: 50, p95: 95, p99: 99 }

/** The smallest value that at least this share of the samples does not exceed. */
export function statisticOf(repetitions: readonly number[][], statistic: Statistic, needed: number): number | null {
  const sorted = repetitions.flat().toSorted((a, b) => a - b)
  if (sorted.length < needed) return null
  return sorted[Math.ceil((PERCENT[statistic] / 100) * sorted.length) - 1] ?? null
}

const incomplete = ({ evidence, reason }: RunRecord, which: string): string | undefined =>
  (reason === null && evidence !== 'unavailable' ? undefined : `${which} ${evidence === 'unavailable' ? 'unavailable' : 'incomplete'}: ${reason ?? 'no reason given'}`)

/** Why the two runs say nothing about each other. */
function incomparable({ candidate, baseline }: Question): string | undefined {
  if (baseline === undefined) return 'no baseline'
  const missing = incomplete(baseline, 'baseline')
  if (missing !== undefined) return missing
  if (failures(baseline).length > 0) return 'baseline broke a correctness guarantee'
  if (baseline.evidence !== candidate.evidence) return `baseline is ${baseline.evidence}, candidate is ${candidate.evidence}`
  const { name, version, settings } = baseline.workload
  const other = [
    ...(name === candidate.workload.name && version === candidate.workload.version ? [] : ['version']),
    ...differing(settings, candidate.workload.settings),
  ]
  return other.length > 0 ? `another workload: ${other.join(', ')}` : undefined
}

const differing = (a: Facts, b: Facts): string[] =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((key) => a[key] !== b[key]).toSorted()

function shortage(repetitions: readonly number[][], needed: number, which: string): string | undefined {
  const count = repetitions.flat().length
  if (count === 0) return `${which} not measured`
  return count < needed ? `${which} has ${count} samples, needs ${needed}` : undefined
}

/** Reconcile persisted observations as well as the live runner's own checks. */
function failures(run: RunRecord) {
  const broken = run.operations.flatMap((each) => each.broken.map((promise) => `${each.operation}: ${promise}`))
  if (run.workload.name !== 'draft-load') return broken
  for (const { operation, metrics } of run.operations) {
    const requested = metrics['requested']?.[0]?.[0]
    const confirmed = metrics['confirmed']?.[0]?.[0]
    const committed = metrics['committed']?.[0]?.[0]
    const unfinished = metrics['unfinishedTasks']?.[0]?.[0]
    if (confirmed !== undefined && committed !== undefined && confirmed !== committed) {
      broken.push(`${operation}: ${confirmed} edits confirmed, ${committed} committed`)
    }
    if (requested !== undefined && confirmed !== undefined && unfinished !== undefined && requested !== confirmed + unfinished) {
      broken.push(`${operation}: completed and unfinished edits do not match the request count`)
    }
    if (unfinished !== undefined && unfinished > 0 && metrics['errorRate']?.[0]?.[0] === 0) {
      broken.push(`${operation}: unfinished edits reported as error-free`)
    }
  }
  return broken
}

function missingLoadSeries(entry: OperationRecord, tasks: number): string | undefined {
  const { metrics, operation } = entry
  const complete = (key: string, length: number) => metrics[key]?.length === 1 && metrics[key]?.[0]?.length === length
  const series = ['attemptsPerTask', 'collisionsPerTask', 'tasksWaiting', 'dispatchMs', 'taskMs']
  const totals = ['requested', 'confirmed', 'committed', 'unfinishedTasks', 'errorRate', 'lostAnswers', 'durationMs',
    'cpuMs', 'growthMiB', 'peakMemoryMiB']
  if (operation.endsWith('/recovery')) totals.push('recoveryDrainMs')
  if (metrics['durationMs']?.[0]?.[0]) totals.push('tasksPerSecond')
  const absent = series.find((key) => !complete(key, tasks)) ?? totals.find((key) => !complete(key, 1))
  if (absent) return absent
  if (metrics['requested']?.[0]?.[0] !== tasks) return 'requested'
  if (metrics['attemptsPerTask']?.[0]?.reduce((sum, count) => sum + count, 0) !== entry.attempts) return 'attemptsPerTask'
  return undefined
}

/** A maximum over a partial trace can miss the one call that was over budget. */
function missingSamples(run: RunRecord, operation: string, metric: string, values: readonly number[][], which: string): string | undefined {
  const entry = run.operations.find((row) => row.operation === operation)
  if (!entry?.attempts) return `${which} has no completed attempts`
  const { attempts } = entry
  const { repetitions, samples } = run.workload.settings
  if (run.workload.name === 'draft-load') {
    const tasks = run.workload.settings['tasks']
    if (typeof tasks !== 'number' || tasks < 1 || attempts < tasks) return `${which} has an incomplete load phase`
    const absent = missingLoadSeries(entry, tasks)
    return absent && `${which} has an incomplete ${absent} series`
  }
  if (run.workload.name === 'local-model') {
    const parallel = run.workload.settings['concurrency']
    if (typeof samples !== 'number' || typeof parallel !== 'number') return `${which} lacks the model profile`
    const requests = ['cold-load', 'cancelled', 'recovery'].includes(operation) ? 1 : operation === 'parallel' ? parallel * samples : samples
    if (operation !== 'cold-load' && operation !== 'cancelled') {
      const tokens = entry.metrics['outputTokens']
      if (tokens?.length !== 1 || tokens[0]?.length !== requests) return `${which} lacks output token counts`
      if (operation === 'recovery' && entry.metrics['endToEndMs']?.[0]?.length !== 1) return `${which} lacks recovery time`
    }
    const length = metric === 'errorRate' ? 1 : requests
    return requests === attempts && values.length === 1 && values[0]?.length === length
      ? undefined : `${which} has an incomplete ${metric} series`
  }
  if (run.workload.name !== 'drafts' || operation === 'process') return undefined
  if (typeof repetitions !== 'number' || typeof samples !== 'number' || attempts !== repetitions * samples) {
    return `${which} has an incomplete draft workload`
  }
  const perRun = ['errorRate', 'callsPerSecond', 'cpuMsPerCall'].includes(metric) ? 1 : samples
  return values.length === repetitions && values.every((group) => group.length === perRun)
    ? undefined : `${which} has an incomplete ${metric} series`
}

function named(value: Facts[string] | undefined): boolean {
  return typeof value === 'string' && value.trim() !== '' && !/^(unknown|unavailable)$/i.test(value.trim())
}

/** Matching omissions provide no evidence that two profiles are comparable. */
function profileGap({ evidence, machine, workload: { name, settings } }: RunRecord): string | undefined {
  const measured = evidence === 'measured'
  if (measured && machine['simulated'] === true) return 'labels simulated hardware as measured'
  if (name === 'local-model') {
    if (!named(machine['hardware'])) return 'model hardware unavailable'
    const fields = ['model', 'modelVersion', 'runtime', 'runtimeVersion', 'quantization', 'cache']
    const counts = ['contextTokens', 'maxOutputTokens', 'concurrency', 'samples', 'shortWords', 'longContextWords']
    if (fields.some((key) => !named(settings[key])) || counts.some((key) => !positive(settings[key])) ||
      !['temperature', 'seed', 'warmUp', 'corpus'].every((key) => typeof settings[key] === 'number')) return 'lacks the model profile'
    if (measured && (settings['model'] === 'fake' || settings['runtime'] === 'fake')) return 'labels a fake model as measured'
  }
  if (name === 'drafts') {
    const fields = ['cpu', 'platform', 'kernel', 'node', 'sqlite', 'temporaryFileSystem']
    if (measured && (fields.some((key) => !named(machine[key])) || !positive(machine['cpus']) ||
      !positive(machine['memoryGiB']))) return 'lacks the draft machine profile'
    const counts = ['bodyLength', 'concurrency', 'samples', 'repetitions', 'maxMs']
    if (counts.some((key) => !positive(settings[key])) || !named(settings['sqlite']) ||
      typeof settings['warmUp'] !== 'number' || typeof settings['storedDrafts'] !== 'number') return 'lacks the draft workload profile'
  }
  return undefined
}

const positive = (value: Facts[string] | undefined) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0

/** Why a value that depends on the machine cannot be trusted or compared. */
function disturbance({ budget: { noise }, candidate, baseline }: Question, values: readonly number[][][]): string | undefined {
  for (const [which, run] of [['candidate', candidate], ['baseline', baseline]] as const) {
    if (run === undefined) continue
    const gap = profileGap(run)
    if (gap) return `${which} ${gap}`
    if (run.evidence === 'simulated') continue
    const { isolated, loadPerCpuBefore, loadPerCpuAfter } = run.conditions
    if (noise.requireIsolated && !isolated) return `${which} machine was not isolated`
    if (Math.max(loadPerCpuBefore, loadPerCpuAfter) > noise.maxLoadPerCpu) return `${which} host was busy`
    // A simulated clock gives the same times for the same code, committed or not.
    if (run.evidence === 'measured' && !run.revision.clean) return `${which} ran uncommitted code`
  }
  const machine = baseline ? differing(baseline.machine, candidate.machine) : []
  if (machine.length > 0) return `another machine: ${machine.join(', ')}`
  return values.some((repetitions) => spreadOf(repetitions) > noise.maxSpread) ? 'repetitions differ too much' : undefined
}

function spreadOf(repetitions: readonly number[][]): number {
  const medians = repetitions.flatMap((samples) => statisticOf([samples], 'median', 1) ?? [])
  if (medians.length === 0) return 0
  const smallest = Math.min(...medians)
  const range = Math.max(...medians) - smallest
  return range === 0 ? 0 : range / smallest
}
