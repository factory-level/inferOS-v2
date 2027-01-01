/** A canary on fake people, a virtual clock and a database in memory. It can recommend a review and no more. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createMemorySink } from '../../infra/decision-trace/sinks.ts'
import { createSqliteDrafts, openDraftDatabase } from '../../infra/drafts/sqlite.ts'
import { createTracer, hasCompleteSequence, type DecisionEvent, type TraceSink } from '../../libs/decision-trace/index.ts'
import { createIds, createVirtualClock } from '../../libs/replay/index.ts'
import {
  findHaltReasons, p95, pathFor, readFlag, rolloutPlan, type FlagState, type HaltReason, type Path, type PathMetrics, type RolloutPlan,
} from '../../libs/rollout/index.ts'
import { openPath, type Scenario } from './paths.ts'

const ROUND_MS = 1000
/** Every tenth person may not save. */
const PEOPLE = Array.from({ length: 60 }, (_, index) =>
  ({ person: `fake-${String(index + 1).padStart(3, '0')}`, draftId: `D-${index + 1}`, maySave: index % 10 !== 9 }))

export const readPlan = (): RolloutPlan =>
  rolloutPlan.parse(JSON.parse(readFileSync(join(import.meta.dirname, 'plan.json'), 'utf8')))

type Summary = Omit<PathMetrics, 'latenciesMs'> & { p95LatencyMs: number | null }

export interface CanaryRecord {
  schema: 'canary-rehearsal/v1'
  scenario: Scenario
  /** As it was before the first request. */
  plan: RolloutPlan
  decision: 'halt' | 'recommend_review'
  reasons: HaltReason[]
  /** A person decides about a release, and not here. */
  releaseAuthorized: false
  elapsedMs: number
  seen: Record<Path, Summary>
  flagAfter: FlagState
  /** Requests of one more round after the decision. */
  requestsAfter: Record<Path, number>
  /** At the end. Each operation made one revision, so both are equal. */
  stored: { operations: number; revisions: number }
}

export async function rehearseCanary(scenario: Scenario, plan: RolloutPlan = readPlan()): Promise<CanaryRecord> {
  rolloutPlan.parse(plan)
  if (plan.windowMs % ROUND_MS !== 0) throw new Error('The rehearsal uses whole seconds for its observation window.')
  const clock = createVirtualClock()
  const wait = (ms: number) => clock.advanceTo(clock.now() + ms)
  const db = openDraftDatabase(':memory:')
  const maySave = (draftId: string) => PEOPLE.some((entry) => entry.draftId === draftId && entry.maySave)
  const submit = {
    current: openPath('current', db, { maySave, wait }),
    candidate: openPath('candidate', db, { maySave, wait, candidate: scenario }),
  }
  const memory = createMemorySink()
  const newId = createIds()
  const lossy = scenario === 'missing-telemetry' ? loseOutcomes(memory, 10) : memory
  const tracers = {
    current: createTracer({ now: clock.now, newId, sink: memory }), candidate: createTracer({ now: clock.now, newId, sink: lossy }),
  }
  const reader = createSqliteDrafts(db, { maySave })
  let flags: unknown = { [plan.flag]: { state: 'canary', percent: plan.percent } }
  const sent: { path: Path; id: string }[] = []

  /** Everybody saves something new, and every third person sends it twice. */
  const runRound = async (round: number) => {
    for (const [index, { person, draftId }] of PEOPLE.entries()) {
      const path = pathFor(readFlag(flags, plan.flag), plan.flag, person)
      const input = {
        draftId, expectedRevision: (await reader.loadDraft(draftId))?.revision ?? 0, operationKey: `op-${round}-${index + 1}`,
        title: 'Synthetic draft', body: `round ${round}`,
      }
      for (let copies = index % 3 === 0 ? 2 : 1; copies > 0; copies -= 1) {
        const trace = tracers[path].begin('draft.save')
        sent.push({ path, id: trace.correlationId })
        // The trace has the failure. The person simply goes on.
        await submit[path](input, trace).catch(() => undefined)
      }
    }
  }

  try {
    let round = 0
    let reasons: HaltReason[]
    do {
      round += 1
      await runRound(round)
      clock.advanceTo(Math.max(clock.now(), round * ROUND_MS))
      reasons = findHaltReasons(plan, clock.now(), measure(sent, memory.events))
      // Until the window ends, too little evidence only means that it is not over.
    } while (clock.now() < plan.windowMs && reasons.every((reason) => reason === 'insufficient_evidence'))

    const elapsedMs = clock.now()
    const seen = measure(sent, memory.events)
    if (reasons.length > 0) flags = { [plan.flag]: { state: 'off' } }
    const before = sent.length
    await runRound(round + 1)
    const after = sent.slice(before)
    return {
      schema: 'canary-rehearsal/v1', scenario, plan, decision: reasons.length > 0 ? 'halt' : 'recommend_review', reasons,
      releaseAuthorized: false, elapsedMs,
      seen: { current: summarize(seen.current), candidate: summarize(seen.candidate) },
      flagAfter: readFlag(flags, plan.flag),
      requestsAfter: {
        current: after.filter(({ path }) => path === 'current').length,
        candidate: after.filter(({ path }) => path === 'candidate').length,
      },
      stored: {
        operations: db.prepare('SELECT operation_key FROM draft_operations').all().length,
        revisions: (await Promise.all(PEOPLE.map(({ draftId }) => reader.loadDraft(draftId))))
          .reduce((total, draft) => total + (draft?.revision ?? 0), 0),
      },
    }
  } finally {
    db.close()
  }
}

/** Every nth outcome never arrives. */
function loseOutcomes(sink: TraceSink, nth: number): TraceSink {
  let outcomes = 0
  return {
    write(event) {
      if (event.event === 'operation.outcome') outcomes += 1
      return event.event === 'operation.outcome' && outcomes % nth === 0 ? undefined : sink.write(event)
    },
  }
}

/** Check every sent request, including those for which the collector saw nothing. */
export function measure(sent: readonly { path: Path; id: string }[], events: readonly DecisionEvent[]): Record<Path, PathMetrics> {
  const byId = Map.groupBy(events, ({ correlationId }) => correlationId)
  const of = (path: Path): PathMetrics => {
    const requests = sent.filter((request) => request.path === path).map(({ id }) => {
      const own = byId.get(id) ?? []
      const find = (name: DecisionEvent['event']) => own.find(({ event }) => event === name)
      return {
        isComplete: find('operation.outcome') !== undefined && own.at(-1)?.event === 'outcome.visible' && hasCompleteSequence(own),
        status: find('operation.outcome')?.status,
        isBroken: find('invariant.failed') !== undefined,
        latencyMs: find('outcome.visible')?.latencyMs,
      }
    })
    return {
      requests: requests.length,
      traced: requests.filter(({ isComplete }) => isComplete).length,
      errors: requests.filter(({ status }) => status === 'failed' || status === 'unknown').length,
      breaches: requests.filter(({ isBroken }) => isBroken).length,
      latenciesMs: requests.flatMap(({ latencyMs }) => latencyMs ?? []),
    }
  }
  return { current: of('current'), candidate: of('candidate') }
}

function summarize({ latenciesMs, ...counts }: PathMetrics): Summary {
  const latency = p95(latenciesMs)
  return { ...counts, p95LatencyMs: Number.isNaN(latency) ? null : latency }
}
