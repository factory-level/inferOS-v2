/**
 * The drafts workload: one person saves, retries after a lost answer, reloads, reuses a key by mistake and
 * retries after losing access. Every call is also checked, so that a fast wrong answer never counts.
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Draft, Drafts, SaveDraftInput } from '../../domains/drafts/index.ts'
import { createMemorySink } from '../../infra/decision-trace/sinks.ts'
import { createMemoryDrafts } from '../../infra/drafts/memory.ts'
import { createSqliteDrafts, openDraftDatabase } from '../../infra/drafts/sqlite.ts'
import { inTemporaryFolder } from '../../infra/performance/machine.ts'
import type { Meter } from '../../infra/performance/meter.ts'
import { createTracer, type DecisionEvent } from '../../libs/decision-trace/index.ts'
import type { OperationRecord } from '../../libs/performance-budget/index.ts'
import { openEditor } from '../draft-fixture/editor.ts'
import { plantMistake, type CandidateName } from './candidates.ts'

/** Raise the version when anything below changes what is measured. Older runs then compare with nothing. */
export const WORKLOAD = { name: 'drafts', version: 1 }

export type Settings = {
  /** Calls of each operation before measuring starts, in every repetition. */
  warmUp: number
  repetitions: number
  /** Measured calls of each operation in one repetition. */
  samples: number
  /** Synthetic drafts already stored when a repetition starts. */
  storedDrafts: number
  bodyLength: number
  concurrency: 1
  /** Whether SQLite writes to a temporary file, as the product does, or stays in memory. */
  sqlite: 'file' | 'memory'
  /** The run stops here and is then incomplete. */
  maxMs: number
}

const DATASET = { storedDrafts: 20, bodyLength: 2_000, concurrency: 1 } as const

export const PROFILES = {
  /** A few dozen calls, for every pull request and for a shared machine. */
  counts: { ...DATASET, warmUp: 1, repetitions: 2, samples: 5, sqlite: 'file', maxMs: 20_000 },
  /** For a made-up clock. */
  simulated: { ...DATASET, warmUp: 0, repetitions: 20, samples: 50, sqlite: 'memory', maxMs: 60_000 },
  /** For an isolated machine only. */
  timings: { ...DATASET, warmUp: 50, repetitions: 20, samples: 100, sqlite: 'file', maxMs: 600_000 },
} satisfies Record<string, Settings>

const DRAFT = 'D-17'
const FIRST_KEY = 42
const STORES = ['memory', 'sqlite'] as const
/** What a simulated clock charges for a call and for each read or write. */
const SIMULATED_MS = { call: 1, access: 0.25 }

export interface Measurement {
  operations: OperationRecord[]
  /** Why it stopped early, or null. */
  reason: string | null
  /** The decision trace of the last call of each operation. */
  traces: { operation: string; events: DecisionEvent[] }[]
}

interface Options {
  settings: Settings
  meter: Meter
  candidate: CandidateName
}

class CeilingReached extends Error {}
class AnswerLost extends Error {}

export async function measureDrafts(options: Options): Promise<Measurement> {
  const { maxMs, repetitions, sqlite } = options.settings
  const deadline = performance.now() + maxMs
  const books = new Map<string, Book>()
  let reason: string | null = null
  await inTemporaryFolder(async (folder) => {
    try {
      for (let repetition = 0; repetition < repetitions; repetition += 1) {
        const file = sqlite === 'file' ? join(folder, `${repetition}.sqlite`) : ':memory:'
        for (const store of STORES) await repeat(options, store, file, books, deadline)
      }
    } catch (error) {
      if (!(error instanceof CeilingReached)) throw error
      reason = `stopped at the ${maxMs} ms ceiling`
    }
  })
  return {
    operations: [
      ...[...books].map(([operation, { attempts, broken, metrics }]) =>
        ({ operation, attempts, broken: [...broken], metrics: Object.fromEntries(metrics) })),
      { operation: 'process', attempts: 1, broken: [], metrics: { peakMemoryMiB: [[options.meter.peakMemoryMiB()]] } },
    ],
    reason,
    traces: [...books].map(([operation, { events }]) => ({ operation, events })),
  }
}

/** What is kept about one operation on one store. */
interface Book {
  attempts: number
  broken: Set<string>
  metrics: Map<string, number[][]>
  events: DecisionEvent[]
}

/** One action of the person, and what has to be true after it. */
interface Action {
  name: 'save' | 'retry' | 'reload' | 'conflict' | 'revoked'
  prepare?: () => Promise<unknown>
  act: () => Promise<unknown>
  /** Undoes what would get in the way of the next action. */
  restore?: () => Promise<unknown>
  expected: unknown
  /** Revisions the draft gains between just before and just after `act`. */
  commits: 0 | 1
}

async function repeat(
  { settings, meter, candidate }: Options, store: (typeof STORES)[number], file: string, books: Map<string, Book>, deadline: number,
): Promise<void> {
  const database = store === 'sqlite' ? openDraftDatabase(file) : undefined
  try {
    let allowed = true
    const access = { maySave: () => allowed }
    const real = database ? createSqliteDrafts(database, access) : createMemoryDrafts(access)
    await seed(real, settings)
    const bench = openBench({ settings, meter, candidate }, real, (value) => { allowed = value })
    for (const action of bench.actions) {
      const name = `${store}/${action.name}`
      const book = books.get(name) ?? { attempts: 0, broken: new Set(), metrics: new Map(), events: [] }
      books.set(name, book)
      const samples: Sample[] = []
      for (let call = 0; call < settings.warmUp + settings.samples; call += 1) {
        if (performance.now() >= deadline) throw new CeilingReached()
        const sample = await bench.take(action)
        sample.broken.forEach((promise) => book.broken.add(promise))
        if (performance.now() >= deadline) throw new CeilingReached()
        if (call >= settings.warmUp) samples.push(sample)
      }
      book.attempts += samples.length
      book.events = samples.at(-1)?.events ?? []
      addRepetition(book.metrics, samples)
    }
  } finally {
    database?.close()
  }
}

interface Sample {
  endToEndMs: number
  handlerMs: number
  cpuMs: number
  reads: number
  writes: number
  /** Null when the store cannot say, as in memory. */
  queries: number | null
  broken: string[]
  events: DecisionEvent[]
}

function addRepetition(metrics: Book['metrics'], samples: readonly Sample[]): void {
  const add = (metric: string, values: number[]) => void metrics.set(metric, [...metrics.get(metric) ?? [], values])
  const total = (read: (sample: Sample) => number) => samples.reduce((sum, sample) => sum + read(sample), 0)
  add('endToEndMs', samples.map(({ endToEndMs }) => endToEndMs))
  add('handlerMs', samples.map(({ handlerMs }) => handlerMs))
  add('storageReads', samples.map(({ reads }) => reads))
  add('storageWrites', samples.map(({ writes }) => writes))
  const queries = samples.flatMap((sample) => sample.queries ?? [])
  if (queries.length === samples.length) add('queries', queries)
  add('errorRate', [total(({ broken }) => (broken.length > 0 ? 1 : 0)) / samples.length])
  add('cpuMsPerCall', [total(({ cpuMs }) => cpuMs) / samples.length])
  const elapsed = total(({ endToEndMs }) => endToEndMs)
  // Calls that took no measurable time have no rate.
  if (elapsed > 0) add('callsPerSecond', [(samples.length * 1000) / elapsed])
}

/** One editor on one fresh store. `real` is asked directly, so that no candidate vouches for its own work. */
function openBench({ settings, meter, candidate }: Options, real: Drafts, setAllowed: (allowed: boolean) => void) {
  const { events, ...sink } = createMemorySink()
  const tracer = createTracer({ now: meter.now, newId: randomUUID, sink })
  const charge = <T>(result: T): T => {
    const counters = events.findLast(({ event }) => event === 'operation.outcome')?.counters
    meter.spend(SIMULATED_MS.call + SIMULATED_MS.access * ((counters?.reads ?? 0) + (counters?.writes ?? 0)))
    return result
  }
  // Every call is traced, also those a candidate makes by itself, because the counts come from the traces.
  const traced: Drafts = {
    saveDraft: async (input, trace) => charge(await real.saveDraft(input, trace ?? tracer.begin('draft.save'))),
    loadDraft: async (draftId, trace) => charge(await real.loadDraft(draftId, trace ?? tracer.begin('draft.load'))),
  }
  const connection = openConnection(plantMistake(candidate, traced, meter), meter)
  let key = FIRST_KEY
  const editor = openEditor(connection.drafts, DRAFT, () => `op-${key++}`, tracer)
  let edit = 0
  let text = ''
  const writeText = () => {
    edit += 1
    text = `${edit} `.padEnd(settings.bodyLength, 'synthetic text ')
  }
  const save = () => editor.save('Synthetic', text)
  const loseAnswer = async () => {
    writeText()
    connection.loseNextAnswer()
    await save().catch((error: unknown) => {
      if (!(error instanceof AnswerLost)) throw error
    })
  }

  const actions: Action[] = [
    { name: 'save', prepare: async () => writeText(), act: save, expected: 'saved', commits: 1 },
    { name: 'retry', prepare: loseAnswer, act: save, expected: 'saved', commits: 0 },
    {
      name: 'reload', expected: true, commits: 0,
      act: async () => {
        const loaded = await editor.reload()
        return loaded?.draftId === DRAFT && loaded.title === 'Synthetic' && loaded.body === text
      },
    },
    {
      name: 'conflict', expected: 'operation_conflict', commits: 0,
      act: async () => {
        const result = await connection.drafts.saveDraft({ ...connection.lastSaved(), body: 'changed content' }, tracer.begin('draft.save'))
        return result.ok ? 'saved' : result.error.code
      },
    },
    {
      name: 'revoked', expected: 'not allowed', commits: 0,
      prepare: async () => {
        await loseAnswer()
        setAllowed(false)
      },
      act: save,
      restore: async () => {
        setAllowed(true)
        await editor.reload()
      },
    },
  ]

  return {
    actions,
    async take({ name, prepare, act, restore, expected, commits }: Action): Promise<Sample> {
      events.length = 0
      await prepare?.()
      // Preserve the lost response that retryOf names. Only the measured call contributes to its counters.
      const context = events.splice(0)
      const before = await real.loadDraft(DRAFT)
      connection.reset()
      const cpuFrom = meter.cpuMs()
      const from = meter.now()
      const answer = await act().catch((error: unknown) => (error instanceof Error ? error.name : 'an unknown error'))
      const endToEndMs = meter.now() - from
      const cpuMs = Math.max(0, meter.cpuMs() - cpuFrom)
      const handlerMs = connection.handlerMs()
      if (tracer.dropped() > 0) throw new Error('trace events were lost, so the counts are incomplete')
      const own = [...events]
      const spent = addCounters(own)
      const expectedCall = name === 'reload' ? 'draft.load' : 'draft.save'
      const broken = [
        ...(own.some(({ event, operation }) => event === 'operation.outcome' && operation === expectedCall) ? [] : ['missing operation outcome']),
        ...(answer === expected ? [] : [`expected "${String(expected)}", received "${String(answer)}"`]),
        ...checkStored(before, await real.loadDraft(DRAFT), commits, text),
        ...(name === 'revoked' && spent.reads + spent.writes > 0 ? ['opened storage for a revoked caller'] : []),
      ]
      await restore?.()
      return { endToEndMs, handlerMs, cpuMs, ...spent, broken, events: [...context, ...own] }
    },
  }
}

/** What all the calls behind one action asked of the store. */
function addCounters(events: readonly DecisionEvent[]): Pick<Sample, 'reads' | 'writes' | 'queries'> {
  const outcomes = events.filter(({ event }) => event === 'operation.outcome')
  const add = (read: (event: DecisionEvent) => number) => outcomes.reduce((sum, event) => sum + read(event), 0)
  const unknown = outcomes.some(({ counters }) => counters.queries === null)
  return {
    reads: add(({ counters }) => counters.reads),
    writes: add(({ counters }) => counters.writes),
    queries: unknown ? null : add(({ counters }) => counters.queries ?? 0),
  }
}

function checkStored(before: Draft | undefined, after: Draft | undefined, commits: number, text: string): string[] {
  const gained = (after?.revision ?? 0) - (before?.revision ?? 0)
  return [
    ...(gained === commits ? [] : [`stored ${gained} new revisions, not ${commits}`]),
    ...(after?.draftId === DRAFT && after.title === 'Synthetic' && after.body === text ? [] : ['stored other text than the person saved']),
  ]
}

async function seed(drafts: Drafts, { storedDrafts, bodyLength }: Settings): Promise<void> {
  for (let index = 1; index <= storedDrafts; index += 1) {
    const name = `seed-${index}`
    const result = await drafts.saveDraft({ draftId: name, expectedRevision: 0, operationKey: name, title: 'Seed', body: 'x'.repeat(bodyLength) })
    if (!result.ok) throw new Error(`the dataset could not be stored: ${result.error.code}`)
  }
}

/** Stands between the editor and the service: it times the service and can lose one answer. */
function openConnection(drafts: Drafts, { now }: Meter) {
  let lose = false
  let spent = 0
  let saved: SaveDraftInput | undefined
  const timed = async <T>(call: () => Promise<T>): Promise<T> => {
    const from = now()
    try {
      return await call()
    } finally {
      spent += now() - from
    }
  }
  const connected: Drafts = {
    async saveDraft(input, trace) {
      const result = await timed(() => drafts.saveDraft(input, trace))
      if (result.ok) saved = input
      if (lose) {
        lose = false
        throw new AnswerLost('the answer was lost')
      }
      return result
    },
    loadDraft: (draftId, trace) => timed(() => drafts.loadDraft(draftId, trace)),
  }
  return {
    drafts: connected,
    loseNextAnswer() {
      lose = true
    },
    lastSaved(): SaveDraftInput {
      if (saved === undefined) throw new Error('nothing was saved yet')
      return saved
    },
    reset() {
      spent = 0
    },
    handlerMs: () => spent,
  }
}
