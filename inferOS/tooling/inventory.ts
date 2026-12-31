import { stripVTControlCharacters } from 'node:util'
import { readCount, readList, readOneOf, readRecord, readString } from './read-json.ts'

/** A test task as the launcher labels it, with the number of commands it has to run. */
export type TestTask = { name: string; steps: number }

/** What one test task reported, summed over the test runs inside it. */
export type TaskResult = {
  status: 'passed' | 'failed' | 'incomplete'
  passed: number
  failed: number
  skipped: number
  todo: number
  /** Names of failing tests and files, sorted, without durations. */
  failures: string[]
}

export type StageResult = {
  name: string
  command: string
  status: 'passed' | 'failed' | 'not-run'
  seconds: number
}

export type Inventory = {
  revision: string
  tools: { node: string; pnpm: string }
  stages: StageResult[]
  tests: Record<string, TaskResult>
}

export type Comparison = {
  /** Differences that need fixing or a reviewed baseline change. Any entry fails the run. */
  regressions: string[]
  /** Differences that are safe to ignore, such as added tests. */
  notes: string[]
}

/** `[34] @gadgets/ui#test: ~/packages/ui$ ... ✗ (exit code: 1)` */
const SUMMARY = /^\s*\[\d+\] (\S+#\S+): .* (✓|✗)(?: \(exit code: (\d+)\))?/
/** SIGKILL, which the launcher sends to the other tasks after a failure. */
const KILLED = 137
/** What `node --test` calls each count. */
const NODE_COUNTS = new Map<string | undefined, 'passed' | 'failed' | 'skipped' | 'todo'>([
  ['pass', 'passed'], ['fail', 'failed'], ['cancelled', 'failed'], ['skipped', 'skipped'], ['todo', 'todo'],
])
const LABEL = /^\[([^\]]+#[^\]]+)\] ?(.*)$/

/**
 * Reads the output of `vp run -v --log labeled`. The launcher kills every running task when one
 * fails, so a task counts only if the summary shows all its commands finished. Otherwise it is
 * `incomplete`, whatever it printed.
 */
export function parseTestLog(log: string, expected: TestTask[]): Record<string, TaskResult> {
  const lines = new Map<string, string[]>(expected.map(({ name }) => [name, []]))
  const exits = new Map<string, number[]>(expected.map(({ name }) => [name, []]))
  for (const raw of stripVTControlCharacters(log).split('\n')) {
    const [, task, output = ''] = LABEL.exec(raw) ?? []
    if (task) lines.get(task)?.push(output)
    const [, finished, mark, exitCode = 1] = SUMMARY.exec(raw) ?? []
    if (finished) exits.get(finished)?.push(mark === '✓' ? 0 : Number(exitCode))
  }
  return Object.fromEntries(expected.toSorted((a, b) => a.name.localeCompare(b.name))
    .map(({ name, steps }) => [name, readTask(lines.get(name) ?? [], exits.get(name) ?? [], steps)]))
}

function readTask(output: string[], exits: number[], steps: number): TaskResult {
  const result: TaskResult = { status: 'incomplete', passed: 0, failed: 0, skipped: 0, todo: 0, failures: [] }
  const failed = exits.some((code) => code !== 0)
  if (exits.includes(KILLED) || (!failed && exits.length < steps)) return result
  result.status = failed ? 'failed' : 'passed'
  const failures = new Set<string>()
  for (const line of output) {
    // Vitest: "Tests  1 failed | 12 passed | 3 skipped (16)".
    const vitest = /^\s*Tests\s+(.*\d+ (?:failed|passed|skipped|todo).*)$/.exec(line)?.[1]
    if (vitest) {
      for (const word of ['passed', 'failed', 'skipped', 'todo'] as const) {
        result[word] += Number(new RegExp(`(\\d+) ${word}`).exec(vitest)?.[1] ?? 0)
      }
    }
    // node --test: "ℹ pass 12".
    const [, label, count] = /^\s*(?:ℹ|#) (pass|fail|cancelled|skipped|todo) (\d+)$/.exec(line) ?? []
    const word = NODE_COUNTS.get(label)
    if (word) result[word] += Number(count)
    const failure = /^\s*(?:FAIL\s+(.+?)|✖ (.+?)(?: \([\d.]+m?s\))?)\s*$/.exec(line)
    const name = failure?.[1] ?? failure?.[2]
    if (name && name !== 'failing tests:') failures.add(name)
  }
  result.failures = [...failures].toSorted()
  return result
}

/** Reads a saved inventory. Throws if any part is missing or malformed. */
export function parseInventory(text: string): Inventory {
  const value: unknown = JSON.parse(text)
  const root = readRecord(value, 'inventory')
  const tools = readRecord(root['tools'], 'tools')
  return {
    revision: readString(root['revision'], 'revision'),
    tools: { node: readString(tools['node'], 'tools.node'), pnpm: readString(tools['pnpm'], 'tools.pnpm') },
    stages: readList(root['stages'], 'stages').map((item) => {
      const stage = readRecord(item, 'stage')
      const name = readString(stage['name'], 'stage name')
      return {
        name,
        command: readString(stage['command'], `${name} command`),
        status: readOneOf(stage['status'], ['passed', 'failed', 'not-run'], `${name} status`),
        seconds: readCount(stage['seconds'], `${name} seconds`),
      }
    }),
    tests: Object.fromEntries(Object.entries(readRecord(root['tests'], 'tests')).map(([name, item]) => {
      const task = readRecord(item, name)
      return [name, {
        status: readOneOf(task['status'], ['passed', 'failed', 'incomplete'], `${name} status`),
        passed: readCount(task['passed'], `${name} passed`),
        failed: readCount(task['failed'], `${name} failed`),
        skipped: readCount(task['skipped'], `${name} skipped`),
        todo: readCount(task['todo'], `${name} todo`),
        failures: readList(task['failures'], `${name} failures`).map((failure) => readString(failure, `${name} failure`)),
      }]
    })),
  }
}

/** Compares a run with the reviewed baseline. Durations never count as a difference. */
export function compareInventories(baseline: Inventory, current: Inventory): Comparison {
  const regressions: string[] = []
  const notes: string[] = []

  for (const before of baseline.stages) {
    const now = current.stages.find(({ name }) => name === before.name)
    if (!now || now.status === 'not-run') regressions.push(`stage ${before.name}: did not run`)
    else if (now.status === 'failed' && before.status !== 'failed') regressions.push(`stage ${before.name}: now fails`)
    else if (now.status === 'passed' && before.status === 'failed') notes.push(`stage ${before.name}: now passes`)
  }
  for (const { name, status } of current.stages) {
    if (status !== 'passed' && !baseline.stages.some((stage) => stage.name === name)) {
      regressions.push(`stage ${name}: ${status}, and not in the baseline`)
    }
  }

  for (const task of new Set([...Object.keys(baseline.tests), ...Object.keys(current.tests)])) {
    const before = baseline.tests[task]
    const now = current.tests[task]
    if (!now || now.status === 'incomplete') {
      regressions.push(`${task}: did not finish`)
      continue
    }
    if (!before) {
      if (now.status === 'failed') regressions.push(`${task}: new task fails`)
      else notes.push(`${task}: new task passes`)
    }
    const known = new Set(before?.failures)
    for (const name of now.failures) if (!known.has(name)) regressions.push(`${task}: new failure: ${name}`)
    if (!before) continue
    if (now.status === 'failed' && before.status !== 'failed') regressions.push(`${task}: now fails`)
    if (now.failed > before.failed) regressions.push(`${task}: ${before.failed} failed before, ${now.failed} now`)
    for (const name of known) if (!now.failures.includes(name)) notes.push(`${task}: no longer fails: ${name}`)
    if (now.passed < before.passed) regressions.push(`${task}: ${before.passed} passed before, ${now.passed} now`)
    if (now.passed > before.passed) notes.push(`${task}: ${now.passed - before.passed} more passed`)
    for (const word of ['skipped', 'todo'] as const) {
      if (now[word] > before[word]) regressions.push(`${task}: ${before[word]} ${word} before, ${now[word]} now`)
    }
  }
  return { regressions, notes }
}
