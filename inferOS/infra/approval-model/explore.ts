/** Visits every state of the approval model, shortest paths first. This is not TLC. */
import { findViolation, INITIAL, isSettled, nextSteps, type Condition, type Property, type State, type Step } from './model.ts'

export interface Options {
  /** Leave out one condition of the design. */
  without?: Condition | undefined
  /** Whether the person and the check answer sooner or later. Progress is only promised if they do. */
  responses?: boolean
  maxStates?: number
  /** Called once for each state. */
  onState?: (state: State) => void
}

export type Verdict =
  | { verdict: 'holds'; states: number; steps: number; depth: number }
  | { verdict: 'broken'; property: Property | 'progress'; trace: string[] }
  /** Not every state was visited, so nothing was shown. */
  | { verdict: 'incomplete'; reason: string }

interface Visited {
  state: State
  depth: number
  cameFrom: { parent: Visited; step: string } | undefined
}

/**
 * Checks each step for a broken promise, and each resting place for progress. Progress is judged by
 * resting places alone, which is only right when no path returns to an earlier state, so that is checked too.
 */
export function explore({ without, responses = true, maxStates = 1_000_000, onState }: Options = {}): Verdict {
  const indexes = new Map([[keyOf(INITIAL), 0]])
  const queue: Visited[] = [{ state: INITIAL, depth: 0, cameFrom: undefined }]
  const successors: number[][] = []
  let steps = 0
  let depth = 0
  let stuck: Visited | undefined

  // The queue grows while it is read.
  for (const here of queue) {
    depth = here.depth
    onState?.(here.state)
    const following = nextSteps(here.state, without)
    const reached: number[] = []
    for (const { name, next } of following) {
      steps++
      const property = findViolation(here.state, next)
      if (property !== undefined) return { verdict: 'broken', property, trace: [...traceTo(here), name] }
      const key = keyOf(next)
      const known = indexes.get(key)
      if (known === undefined && queue.length >= maxStates) return { verdict: 'incomplete', reason: `stopped at ${maxStates} states` }
      if (known === undefined) {
        indexes.set(key, queue.length)
        reached.push(queue.length)
        queue.push({ state: next, depth: here.depth + 1, cameFrom: { parent: here, step: name } })
      } else {
        reached.push(known)
      }
    }
    successors.push(reached)
    const moves = following.some(({ kind }) => kind === 'worker' || (responses && kind === 'response'))
    if (!moves && !isSettled(here.state)) stuck ??= here
  }

  if (stuck !== undefined) return { verdict: 'broken', property: 'progress', trace: traceTo(stuck) }
  if (hasCycle(successors)) return { verdict: 'incomplete', reason: 'a path can repeat, so progress was not shown' }
  return { verdict: 'holds', states: queue.length, steps, depth }
}

/** Takes the named steps from the start and returns every state on the way. Throws if one is not possible. */
export function replay(trace: readonly string[], without?: Condition): State[] {
  const states = [INITIAL]
  let state = INITIAL
  for (const name of trace) {
    const step: Step | undefined = nextSteps(state, without).find((candidate) => candidate.name === name)
    if (step === undefined) throw new Error(`not possible here: ${name}`)
    state = step.next
    states.push(state)
  }
  return states
}

/** Equal for two states exactly when they differ in nothing but the order in which decisions or writes arrived. */
function keyOf(state: State): string {
  const { revision, check, authority, cancelled, approved, rejected, stray, operations, writes, workers, crashes } = state
  return [
    revision, check, authority, cancelled, approved.toSorted().join('+'), rejected.toSorted().join('+'), stray?.from, stray?.revision,
    operations['op-42'], operations['op-43'], writes.map((write) => `${write.operation}:${write.revision}`).toSorted().join('+'), crashes,
    ...workers.map((worker) => `${worker.at} ${worker.operation} ${worker.revision} ${worker.result}`),
  ].join()
}

function traceTo(end: Visited): string[] {
  const names: string[] = []
  for (let at = end; at.cameFrom !== undefined; at = at.cameFrom.parent) names.unshift(at.cameFrom.step)
  return names
}

/** Takes away states that nothing leads to until none are left. What remains is on or behind a cycle. */
export function hasCycle(successors: readonly (readonly number[])[]): boolean {
  const incoming = successors.map(() => 0)
  for (const targets of successors) for (const target of targets) incoming[target] = (incoming[target] ?? 0) + 1
  const free = [...incoming.keys()].filter((index) => incoming[index] === 0)
  let removed = 0
  for (let index = free.pop(); index !== undefined; index = free.pop()) {
    removed++
    for (const target of successors[index] ?? []) {
      const left = (incoming[target] ?? 0) - 1
      incoming[target] = left
      if (left === 0) free.push(target)
    }
  }
  return removed < successors.length
}
