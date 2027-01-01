/**
 * Measures a model through the one interface below. Only a fake is connected, so that reports can be tested
 * without a model. A real runtime would implement `LocalModel` in infra/. See docs/performance.md.
 */
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { startRecord } from '../../infra/performance/machine.ts'
import { simulatedMeter, type Meter } from '../../infra/performance/meter.ts'
import { budgetFile, type OperationRecord, type RunRecord } from '../../libs/performance-budget/index.ts'

export const budget = budgetFile.parse(JSON.parse(readFileSync(new URL('budget.json', import.meta.url), 'utf8')))

export interface LocalModel {
  load(): Promise<void>
  /** The answer, one token at a time. Stops soon after `signal` is aborted. */
  generate(prompt: string, signal: AbortSignal): AsyncIterable<string>
}

/** Times of a made-up model on made-up hardware. */
export interface FakeModel {
  hardware: string
  loadMs: number
  readMsPerWord: number
  writeMs: number
  answer?: string
  ignoresCancel?: boolean
}

export const FIXTURES = ['reference', 'slower', 'invalid', 'ignored-cancel', 'other-hardware'] as const
type Fixture = (typeof FIXTURES)[number]
export type Subject = { kind: 'fixture'; fixture: Fixture } | { kind: 'fake'; model: FakeModel } | { kind: 'missing'; reason: string }

/** Repeatable profiles for the CLI. These describe only the fake. */
const reference: FakeModel = { hardware: 'synthetic-reference-a', loadMs: 900, readMsPerWord: 0.1, writeMs: 20 }
const profiles: Record<Fixture, FakeModel> = {
  reference,
  slower: { ...reference, writeMs: 30 },
  invalid: { ...reference, writeMs: 1, answer: '{"title": " "}' },
  'ignored-cancel': { ...reference, ignoresCancel: true },
  'other-hardware': { ...reference, hardware: 'synthetic-reference-b' },
}

const GOOD_ANSWER = '{"title": "Notes on the plan for D-17"}'
/** What the product accepts as an answer. */
const contract = z.strictObject({ title: z.string().max(200).regex(/\S/) })

const CORPUS = { short: 'Title this: draft D-17', 'long-context': `Title this: ${'synthetic '.repeat(2_000)}` }
/** Everything that must be equal before two results are compared. A real runtime fills in its own. */
const SETTINGS = {
  corpus: 1, model: 'fake', modelVersion: '1', runtime: 'fake', runtimeVersion: '1', quantization: 'none', contextTokens: 4_096,
  maxOutputTokens: 64, cache: 'empty before the load, warm after it', concurrency: 2, temperature: 0, seed: 17, samples: 20,
  shortWords: 4, longContextWords: 2_002, warmUp: 0,
}

export async function runModel(subject: Subject): Promise<RunRecord> {
  const finish = startRecord(false)
  const command = 'node inferOS/apps/draft-performance/cli.ts model'
  const fixed = {
    owner: budget.owner, trigger: 'reporting fixture', command,
    workload: { name: 'local-model', version: 2, settings: SETTINGS },
  }
  if (subject.kind === 'missing') return finish({
    ...fixed, workload: { ...fixed.workload, settings: { model: 'unavailable' } },
    evidence: 'unavailable', reason: subject.reason, operations: [],
  })
  const model = subject.kind === 'fixture' ? profiles[subject.fixture] : subject.model
  const rerun = subject.kind === 'fixture' ? `${command} --fixture ${subject.fixture}` : 'pnpm --filter @inferos/core test:run apps/model-performance'
  const meter = simulatedMeter()
  const operations = await measureModel(fakeModel(model, meter), meter)
  return finish({ ...fixed, command: rerun, evidence: 'simulated', reason: null, operations }, {
    simulated: true, hardware: model.hardware, peakRam: 'unavailable', peakVram: 'unavailable',
  })
}

async function measureModel(model: LocalModel, meter: Meter): Promise<OperationRecord[]> {
  const from = meter.now()
  await model.load()
  const load: OperationRecord = { operation: 'cold-load', attempts: 1, broken: [], metrics: { loadMs: [[meter.now() - from]] } }
  const ask = (prompt: string) => request(model, meter, prompt)
  const repeated = async (operation: string, run: () => Promise<Answer[]>): Promise<OperationRecord> => {
    const answers: Answer[] = []
    for (let sample = 0; sample < SETTINGS.samples; sample += 1) answers.push(...await run())
    return describe(operation, answers)
  }
  const short = await repeated('short', async () => [await ask(CORPUS.short)])
  const long = await repeated('long-context', async () => [await ask(CORPUS['long-context'])])
  const parallel = await repeated('parallel', () =>
    Promise.all(Array.from({ length: SETTINGS.concurrency }, () => ask(CORPUS.short))))
  const cancelled = await cancelOnce(model, meter)
  return [load, short, long, parallel, cancelled, describe('recovery', [await ask(CORPUS.short)])]
}

interface Answer {
  firstTokenMs: number
  endToEndMs: number
  /** Null when there were too few tokens for a rate. */
  tokensPerSecond: number | null
  valid: boolean
  outputTokens: number
}

async function request(model: LocalModel, { now }: Meter, prompt: string): Promise<Answer> {
  const from = now()
  let firstAt: number | undefined
  let text = ''
  let tokens = 0
  const controller = new AbortController()
  for await (const token of model.generate(prompt, controller.signal)) {
    firstAt ??= now()
    tokens += 1
    if (tokens > SETTINGS.maxOutputTokens) {
      controller.abort()
      break
    }
    text += token
  }
  const end = now()
  const first = firstAt ?? end
  return {
    firstTokenMs: first - from, endToEndMs: end - from,
    // The first token also took the reading, so it does not count towards the rate.
    tokensPerSecond: tokens > 1 && end > first ? ((tokens - 1) * 1000) / (end - first) : null,
    valid: !controller.signal.aborted && keepsContract(text), outputTokens: tokens,
  }
}

function keepsContract(text: string): boolean {
  try {
    return contract.safeParse(JSON.parse(text)).success
  } catch {
    return false
  }
}

function describe(operation: string, answers: readonly Answer[]): OperationRecord {
  const invalid = answers.filter(({ valid }) => !valid).length
  return {
    operation, attempts: answers.length, broken: invalid > 0 ? ['answered outside the contract'] : [],
    metrics: {
      firstTokenMs: [answers.map(({ firstTokenMs }) => firstTokenMs)],
      endToEndMs: [answers.map(({ endToEndMs }) => endToEndMs)],
      tokensPerSecond: [answers.flatMap(({ tokensPerSecond }) => tokensPerSecond ?? [])],
      outputTokens: [answers.map(({ outputTokens }) => outputTokens)],
      errorRate: [[invalid / answers.length]],
    },
  }
}

/** Cancels after the second token. At most one more may arrive. */
async function cancelOnce(model: LocalModel, { now }: Meter): Promise<OperationRecord> {
  const controller = new AbortController()
  let tokens = 0
  let cancelledAt: number | undefined
  for await (const _token of model.generate(CORPUS.short, controller.signal)) {
    tokens += 1
    if (tokens > 3) break
    if (tokens !== 2) continue
    cancelledAt = now()
    controller.abort()
  }
  if (cancelledAt === undefined) {
    return { operation: 'cancelled', attempts: 1, broken: ['the response ended before cancellation'], metrics: {} }
  }
  return {
    operation: 'cancelled', attempts: 1, broken: tokens > 3 ? ['went on after it was cancelled'] : [],
    metrics: { stopMs: [[now() - cancelledAt]] },
  }
}

function fakeModel(
  { loadMs, readMsPerWord, writeMs, answer = GOOD_ANSWER, ignoresCancel = false }: FakeModel, { spend }: Meter,
): LocalModel {
  return {
    async load() {
      spend(loadMs)
    },
    async* generate(prompt, signal) {
      spend(prompt.trim().split(/\s+/).length * readMsPerWord)
      for (const token of answer.split(/(?<= )/)) {
        if (signal.aborted && !ignoresCancel) return
        spend(writeMs)
        yield token
      }
    },
  }
}
