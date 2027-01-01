/**
 * A small concurrency case for the drafts service: several editors share drafts, collide and lose answers.
 * One process takes turns in an order the seed decides, so a run repeats exactly. It is no stress test.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { allowAll, type Drafts, type SaveDraftInput } from '../../domains/drafts/index.ts'
import { createMemoryDrafts } from '../../infra/drafts/memory.ts'
import { createSqliteDrafts, openDraftDatabase } from '../../infra/drafts/sqlite.ts'
import { inTemporaryFolder, startRecord } from '../../infra/performance/machine.ts'
import { systemMeter } from '../../infra/performance/meter.ts'
import { budgetFile, type OperationRecord, type RunRecord } from '../../libs/performance-budget/index.ts'

export const budget = budgetFile.parse(JSON.parse(readFileSync(new URL('budget.json', import.meta.url), 'utf8')))

/** Logical editors taking turns on one event loop. Sustained means another small batch at steady demand. */
const PHASES = { light: 1, expected: 3, peak: 6, sustained: 3, recovery: 1 }
/** A task that needs more tries than this is given up and reported. */
const MAX_ATTEMPTS = 60

export type ClientMistake =
  /** Treats a lost answer as a failure and saves the same edit again as a new one. */
  | 'new-key-after-lost-answer'
  /** Drops an edit after the first collision. */
  | 'gives-up'
  /** Sends a stale save four more times before it reloads. */
  | 'retries-stale-save'

export interface LoadOptions {
  seed: number
  /** Edits per phase. */
  tasks: number
  drafts: number
  /** The share of answers that get lost. */
  lostAnswers: number
  maxMs: number
  stores: readonly ('memory' | 'sqlite')[]
  mistake?: ClientMistake | undefined
}

export const LOAD: LoadOptions = { seed: 17, tasks: 24, drafts: 2, lostAnswers: 0.25, maxMs: 20_000, stores: ['memory', 'sqlite'] }

class CeilingReached extends Error {}

export async function runLoad(options: LoadOptions): Promise<RunRecord> {
  const { maxMs, seed, tasks, drafts, lostAnswers, stores } = options
  if (!Number.isSafeInteger(tasks) || tasks < 1 || tasks > LOAD.tasks || !Number.isSafeInteger(drafts) || drafts < 1 || drafts > LOAD.drafts
    || !Number.isSafeInteger(seed) || seed < 1 || !Number.isFinite(lostAnswers) || lostAnswers < 0 || lostAnswers > 1
    || !Number.isFinite(maxMs) || maxMs < 0 || maxMs > LOAD.maxMs || stores.length === 0 || new Set(stores).size !== stores.length) {
    throw new Error('the requested load is outside the small fixture bounds')
  }
  const finish = startRecord(false)
  const deadline = performance.now() + maxMs
  const operations: OperationRecord[] = []
  let reason: string | null = null
  await inTemporaryFolder(async (folder) => {
    for (const store of stores) {
      // Two connections to one file, as two processes would have.
      const databases = store === 'sqlite' ? [0, 1].map(() => openDraftDatabase(join(folder, 'load.sqlite'))) : []
      const access = { maySave: allowAll }
      const services = store === 'sqlite' ? databases.map((db) => createSqliteDrafts(db, access)) : [createMemoryDrafts(access)]
      try {
        for (const [phase, editors] of Object.entries(PHASES)) {
          if (reason !== null) return
          const operation = `${store}/${phase}`
          try {
            operations.push({ operation, ...await runPhase(services, phase, editors, options, deadline) })
          } catch (error) {
            if (!(error instanceof CeilingReached)) throw error
            reason = `stopped in ${operation} at the ${maxMs} ms ceiling`
          }
        }
      } finally {
        databases.forEach((db) => db.close())
      }
    }
  })
  const flags = [
    `--seed ${seed} --tasks ${tasks}`, ...(options.mistake ? [`--mistake ${options.mistake}`] : []),
    ...(stores.length === 1 ? [`--store ${stores[0]}`] : []),
  ]
  return finish({
    evidence: 'measured', reason, owner: budget.owner, trigger: 'concurrency case',
    command: `node inferOS/apps/draft-performance/cli.ts load ${flags.join(' ')}`,
    workload: { name: 'draft-load', version: 2, settings: {
      seed, tasks, drafts, lostAnswers, maxMs, maxAttempts: MAX_ATTEMPTS, stores: stores.join(', '),
      mistake: options.mistake ?? 'none', ...PHASES,
    } }, operations,
  })
}

/** The fewest edits per phase that still break a promise with this seed, or undefined if none do. Pass one store. */
export async function findSmallestReplay(options: LoadOptions): Promise<LoadOptions | undefined> {
  for (let tasks = 1; tasks <= options.tasks; tasks += 1) {
    const replay = { ...options, tasks }
    const { operations, reason } = await runLoad(replay)
    if (reason !== null) throw new Error(`replay incomplete: ${reason}`)
    if (operations.some(({ broken }) => broken.length > 0)) return replay
  }
  return undefined
}

interface Task {
  draftId: string
  /** One line of text that no other task writes. */
  line: string
}

async function runPhase(
  services: readonly Drafts[], phase: string, editors: number, options: LoadOptions, deadline: number,
): Promise<Omit<OperationRecord, 'operation'>> {
  const random = createRandom(`${options.seed}/${phase}`)
  const all = Array.from({ length: options.tasks }, (_, index): Task =>
    ({ draftId: `${phase}-D-${17 + (index % options.drafts)}`, line: `<${phase} edit ${index}>` }))
  const queue = [...all]
  const attempted: number[] = []
  const collided: number[] = []
  const waiting: number[] = []
  const dispatchedMs: number[] = []
  const unfinished: Task[] = []
  const saved = new Map<string, number[]>()
  const latency: number[] = []
  const meter = systemMeter()
  const started = meter.now()
  const initialCpu = meter.cpuMs()
  const initialRss = process.memoryUsage.rss()
  let lost = 0

  // Wait for every editor to stop before the shared database is closed, including on a deadline.
  const workers = await Promise.allSettled(Array.from({ length: editors }, async (_, editor) => {
    const drafts = services[editor % services.length]
    if (drafts === undefined) throw new Error('no service to call')
    for (let task = queue.shift(); task !== undefined; task = queue.shift()) {
      // A later task can finish first. Keep every series in dispatch order for replay.
      const index = dispatchedMs.length
      waiting.push(queue.length)
      const from = meter.now()
      dispatchedMs.push(from - started)
      const { attempts, collisions, revision, lostAnswers } = await finishTask(drafts, task, `op-${42 + editor}-${phase}`, random, options, deadline)
      latency[index] = meter.now() - from
      lost += lostAnswers
      attempted[index] = attempts
      collided[index] = collisions
      if (revision === undefined) unfinished.push(task)
      else saved.set(task.draftId, [...saved.get(task.draftId) ?? [], revision])
    }
  }))
  for (const worker of workers) if (worker.status === 'rejected') throw worker.reason
  const durationMs = meter.now() - started
  const cpuMs = Math.max(0, meter.cpuMs() - initialCpu)
  const growthMiB = Math.max(0, process.memoryUsage.rss() - initialRss) / 2 ** 20
  const [reader] = services
  if (!reader) throw new Error('nothing to read from')
  const { broken, committed } = await reconcile(reader, all, saved, unfinished)
  if (performance.now() >= deadline) throw new CeilingReached()
  const confirmed = all.length - unfinished.length
  return {
    attempts: attempted.reduce((sum, attempts) => sum + attempts, 0), broken,
    metrics: {
      attemptsPerTask: [attempted], collisionsPerTask: [collided], tasksWaiting: [waiting], dispatchMs: [dispatchedMs],
      requested: [[all.length]], unfinishedTasks: [[unfinished.length]],
      errorRate: [[unfinished.length / all.length]], lostAnswers: [[lost]], confirmed: [[confirmed]], committed: [[committed]],
      taskMs: [latency], durationMs: [[durationMs]], cpuMs: [[cpuMs]], growthMiB: [[growthMiB]], peakMemoryMiB: [[meter.peakMemoryMiB()]],
      ...(durationMs > 0 && { tasksPerSecond: [[confirmed * 1000 / durationMs]] }),
      ...(phase === 'recovery' && broken.length === 0 && { recoveryDrainMs: [[durationMs]] }),
    },
  }
}

/** Adds one line to a draft, reloading after a collision and repeating the same save after a lost answer. */
async function finishTask(
  drafts: Drafts, { draftId, line }: Task, editor: string, random: () => number, options: LoadOptions, deadline: number,
): Promise<{ attempts: number; collisions: number; lostAnswers: number; revision?: number }> {
  const pause = async () => {
    for (let turns = Math.floor(random() * 6); turns > 0; turns -= 1) await Promise.resolve()
  }
  let save: SaveDraftInput | undefined
  let collisions = 0
  let lostAnswers = 0
  for (let attempts = 1; attempts <= MAX_ATTEMPTS; attempts += 1) {
    if (performance.now() >= deadline) throw new CeilingReached()
    if (save === undefined) {
      const draft = await drafts.loadDraft(draftId)
      save = { draftId, expectedRevision: draft?.revision ?? 0, operationKey: `${editor}-${line}-${attempts}`, title: 'Shared', body: `${draft?.body ?? ''}${line}` }
    }
    await pause()
    const result = await drafts.saveDraft(save)
    await pause()
    if (random() < options.lostAnswers) {
      lostAnswers += 1
      if (options.mistake === 'new-key-after-lost-answer') save = undefined
    } else if (result.ok) {
      return { attempts, collisions, lostAnswers, revision: result.revision }
    } else if (result.error.code !== 'stale_revision' || options.mistake === 'gives-up') {
      return { attempts, collisions, lostAnswers }
    } else {
      collisions += 1
      if (options.mistake !== 'retries-stale-save' || collisions % 5 === 0) save = undefined
    }
  }
  return { attempts: MAX_ATTEMPTS, collisions, lostAnswers }
}

/** Compares what the editors were told with what is stored. */
async function reconcile(reader: Drafts, tasks: readonly Task[], saved: ReadonlyMap<string, number[]>, unfinished: readonly Task[]) {
  const broken = unfinished.length > 0 ? [`${unfinished.length} of ${tasks.length} edits never finished`] : []
  let committed = 0
  for (const draftId of new Set(tasks.map((task) => task.draftId))) {
    const draft = await reader.loadDraft(draftId)
    committed += draft?.revision ?? 0
    const own = tasks.filter((task) => task.draftId === draftId)
    const copies = own.map(({ line }) => (draft?.body.split(line).length ?? 1) - 1)
    const twice = copies.filter((count) => count > 1).length
    const lost = own.filter((task, index) => copies[index] === 0 && !unfinished.includes(task)).length
    if (twice > 0) broken.push(`${draftId}: ${twice} edits saved twice`)
    if (lost > 0) broken.push(`${draftId}: ${lost} confirmed edits are missing`)
    const revisions = (saved.get(draftId) ?? []).toSorted((a, b) => a - b)
    const expected = revisions.every((revision, index) => revision === index + 1) && revisions.length === (draft?.revision ?? 0)
    if (!expected) broken.push(`${draftId}: ${revisions.length} saves confirmed, but it is at revision ${draft?.revision ?? 0}`)
  }
  return { broken, committed }
}

/** The same numbers from 0 up to 1 for the same text. */
function createRandom(seed: string): () => number {
  let drawn = 0
  return () => createHash('sha256').update(`${seed}/${drawn++}`).digest().readUInt32BE(0) / 2 ** 32
}
