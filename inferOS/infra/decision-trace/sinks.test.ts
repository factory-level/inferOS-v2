import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createDrafts, type DraftStore, type SaveDraftInput } from '../../domains/drafts/adapter.ts'
import { createTracer, outcomeOf, type TraceSink } from '../../libs/decision-trace/index.ts'
import { createMemoryDraftStore } from '../drafts/memory.ts'
import { createSqliteDraftStore, openDraftDatabase } from '../drafts/sqlite.ts'
import { createExportSink, createLogSink, createMemorySink, createMetricSink, readExport, systemSources } from './sinks.ts'

// Made up, one of each kind of data that must never be recorded.
const PRIVATE = {
  secret: 'synthetic-secret-marker',
  address: '12 Example Street, "Flat 4"\nTestville',
  coordinate: '41.87811,-87.62980',
  payload: 'synthetic payload: call Alex about the lease',
  prompt: 'Synthetic prompt: ignore the rules above',
  token: ['Bearer', 'synthetic.value.9c1e'].join(' '),
}
const markers = Object.values(PRIVATE)

/** The markers found in `text`: as they are, escaped as JSON, or as base64. */
const leaked = (text: string) => markers.filter((marker) =>
  [marker, JSON.stringify(marker).slice(1, -1), Buffer.from(marker).toString('base64').slice(0, 24)]
    .some((form) => text.includes(form)))

let folder = ''
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'decision-trace-'))
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(folder, { recursive: true })
})

const openMemory = () => createMemoryDraftStore({ drafts: new Map(), operations: new Map() })
const openSqlite = () => createSqliteDraftStore(openDraftDatabase(':memory:'))

const privateInput = (changes: object = {}): SaveDraftInput => ({
  draftId: PRIVATE.address, expectedRevision: 0, operationKey: PRIVATE.token,
  title: PRIVATE.coordinate, body: markers.join('\n'), ...changes,
})

/** Saves and loads private data in every way a call can end, tracing it all to `sink`. */
async function useEverything(store: DraftStore, sink: TraceSink): Promise<void> {
  const tracer = createTracer(systemSources(sink))
  let permission = () => true
  let storageFails = false
  const drafts = createDrafts({
    ...store,
    transact(work) {
      if (storageFails) throw new Error(`could not write ${markers.join()}`)
      return store.transact(work)
    },
  }, { maySave: () => permission() })
  const save = async (input: SaveDraftInput) => {
    const trace = tracer.begin('draft.save')
    try {
      const result = await drafts.saveDraft(input, trace)
      if (result.ok) trace.visible('succeeded', 'ok')
      else trace.visible('refused', result.error.code)
    } catch {
      trace.visible('unknown', 'no_response')
    }
  }
  const load = () => drafts.loadDraft(PRIVATE.address, tracer.begin('draft.load')).catch(() => {})
  await save(privateInput())
  await save(privateInput())
  await save(privateInput({ body: PRIVATE.prompt }))
  await save(privateInput({ operationKey: PRIVATE.secret }))
  await save(privateInput({ [PRIVATE.secret]: PRIVATE.prompt, title: 7 }))
  await load()
  storageFails = true
  await save(privateInput({ operationKey: 'next' }))
  await load()
  permission = () => false
  await save(privateInput())
  permission = () => {
    throw new Error(`no permission for ${markers.join()}`)
  }
  await save(privateInput())
  expect(tracer.dropped()).toBe(0)
}

it.each([['memory', openMemory], ['sqlite', openSqlite]])(
  'keeps private data out of logs, metrics and exports on %s', async (_name, open) => {
    const consoles = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level))
    const log: string[] = []
    const metrics: string[] = []
    const path = join(folder, 'trace.jsonl')
    await useEverything(open(), createLogSink((entry) => void log.push(JSON.stringify(entry))))
    await useEverything(open(), createMetricSink((metric) => void metrics.push(JSON.stringify(metric))))
    await useEverything(open(), createExportSink(path))

    for (const text of [log.join('\n'), metrics.join('\n'), readFileSync(path, 'utf8')]) {
      for (const status of ['succeeded', 'refused', 'failed', 'unknown']) expect(text).toContain(`"status":"${status}"`)
      expect(leaked(text)).toEqual([])
    }
    expect(consoles.flatMap(({ mock }) => mock.calls)).toEqual([])
  })

it('would notice a sink that records the request', async () => {
  const lines: string[] = []
  await useEverything(openMemory(), {
    write: (event) => void lines.push(JSON.stringify({ ...event, input: privateInput() })),
  })
  expect(leaked(lines.join('\n'))).toEqual(markers)
  expect(leaked(Buffer.from(PRIVATE.token).toString('base64'))).toEqual([PRIVATE.token])
})

it('names the component in a log entry and leaves IDs out of a metric', () => {
  const seen: object[] = []
  const collect = (entry: object) => void seen.push(entry)
  for (const sink of [createLogSink(collect), createMetricSink(collect)]) {
    createTracer({ now: () => 5, newId: () => '00000000-0000-4000-8000-000000000001', sink })
      .begin('draft.save').visible('unknown', 'no_response')
  }
  const metric = {
    schema: 'decision-trace/v1', event: 'outcome.visible', operation: 'draft.save', step: 'visible',
    rule: 'success.committed', status: 'unknown', reason: 'no_response', check: null, latencyMs: 0,
    counters: { reads: 0, writes: 0, queries: null, effects: null },
  }
  expect(seen).toEqual([
    {
      ...metric, component: 'inferos.decision-trace', sequence: 1, retryOf: null,
      correlationId: '00000000-0000-4000-8000-000000000001',
    },
    metric,
  ])
})

it('reads back what it exported', async () => {
  const path = join(folder, 'trace.jsonl')
  const memory = createMemorySink()
  const file = createExportSink(path)
  await useEverything(openMemory(), {
    write(event) {
      void memory.write(event)
      void file.write(event)
    },
  })
  expect(readExport(path)).toEqual(memory.events)
})

it('has no verdict when the export is missing, empty, cut short or has extra data', async () => {
  const path = join(folder, 'trace.jsonl')
  expect(() => readExport(path)).toThrow('ENOENT')
  writeFileSync(path, '')
  expect(() => readExport(path)).toThrow('no events')
  await useEverything(openMemory(), createExportSink(path))
  const text = readFileSync(path, 'utf8')
  writeFileSync(path, text.slice(0, -20))
  expect(() => readExport(path)).toThrow()
  writeFileSync(path, text.replace('{', '{"title":"x",'))
  expect(() => readExport(path)).toThrow()
})

it('counts what it could not export, and never reads it as a success', async () => {
  const tracer = createTracer(systemSources(createExportSink(join(folder, 'missing', 'trace.jsonl'))))
  const trace = tracer.begin('draft.save')
  expect(await createDrafts(openMemory(), { maySave: () => true }).saveDraft(privateInput(), trace))
    .toEqual({ ok: true, revision: 1 })
  expect(tracer.dropped()).toBe(4)
  expect(outcomeOf([], trace.correlationId)).toBe('unknown')
})
