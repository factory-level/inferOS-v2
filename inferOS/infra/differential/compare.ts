/**
 * Sends the same steps to several implementations and compares them after each one. Knows nothing about
 * what they do: each domain supplies its own participants. See docs/differential-tests.md.
 */
import { isDeepStrictEqual } from 'node:util'

/** What can be seen after one step, in a form that every participant can produce. */
export interface Observation {
  reply: unknown
  /** Everything stored. */
  state: unknown
  /** What the step did besides answering. */
  effects: unknown
}

export interface Participant<Step> {
  act(step: Step): Promise<Observation>
  close(): void
}

/** Right answers that do not come from the code under test. */
export interface Reference<Step> {
  open(): Participant<Step>
  /** Leaves out what the reference cannot know. Implementations are compared with each other in full. */
  comparable(observation: Observation): Observation
}

export interface Comparison<Step> {
  /** Two or more. Each call opens a fresh one. */
  implementations: Readonly<Record<string, () => Participant<Step>>>
  /** Without one, a mistake that all of them share goes unnoticed. */
  reference?: Reference<Step>
}

export interface Finding {
  verdict: 'implementations-differ' | 'shared-wrong-answer'
  /** Counts from 1. */
  step: number
  part: keyof Observation
  /** What each one showed for that part, with the right answer under `reference` if there is one. */
  seen: Record<string, unknown>
}

const PARTS = ['reply', 'state', 'effects'] as const
type Shown = readonly (readonly [name: string, observation: Observation])[]

/** The first disagreement, or undefined if there is none. */
export async function compare<Step>(
  { implementations, reference }: Comparison<Step>, steps: readonly Step[],
): Promise<Finding | undefined> {
  if (Object.keys(implementations).length < 2) throw new Error('a comparison needs at least two implementations')
  if (steps.length === 0) throw new Error('there are no steps, so nothing was compared')
  const opened: Participant<Step>[] = []
  const open = (start: () => Participant<Step>) => {
    const participant = start()
    opened.push(participant)
    return participant
  }
  try {
    const compared = Object.entries(implementations).map(([name, start]) => [name, open(start)] as const)
    const expected = reference && { participant: open(() => reference.open()), comparable: reference.comparable }
    for (const [index, step] of steps.entries()) {
      const shown: [string, Observation][] = []
      for (const [name, participant] of compared) shown.push([name, await participant.act(step)])
      const first = shown[0]?.[1]
      const differs = first && firstPart(shown, first)
      if (differs) return { verdict: 'implementations-differ', step: index + 1, part: differs, seen: pick(shown, differs) }
      if (!expected) continue
      const right = await expected.participant.act(step)
      const reduced = shown.map(([name, observation]) => [name, expected.comparable(observation)] as const)
      const wrong = firstPart(reduced, right)
      if (wrong) {
        return { verdict: 'shared-wrong-answer', step: index + 1, part: wrong, seen: pick([...reduced, ['reference', right]], wrong) }
      }
    }
    return undefined
  } finally {
    for (const participant of opened) participant.close()
  }
}

/** The first part in which any of them does not show `right`. */
const firstPart = (shown: Shown, right: Observation) =>
  PARTS.find((part) => shown.some(([, observation]) => !isDeepStrictEqual(observation[part], right[part])))

const pick = (shown: Shown, part: keyof Observation) =>
  Object.fromEntries(shown.map(([name, observation]) => [name, observation[part]]))

export const describeFinding = ({ verdict, step, part, seen }: Finding): string =>
  [`${verdict}: ${part} after step ${step}`, ...Object.entries(seen).map(([name, value]) => `  ${name}: ${JSON.stringify(value)}`)].join('\n')
