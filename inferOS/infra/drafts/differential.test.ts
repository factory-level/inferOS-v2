// Memory, SQLite and a history of accepted saves. See docs/differential-tests.md.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createDrafts, type Drafts, type DraftStore, type SaveDraftInput } from '../../domains/drafts/adapter.ts'
import type { SaveDraftResult } from '../../domains/drafts/index.ts'
import { createTracer } from '../../libs/decision-trace/index.ts'
import { createMemorySink } from '../decision-trace/sinks.ts'
import { compare, describeFinding, type Comparison, type Finding, type Observation, type Participant } from '../differential/compare.ts'
import { createMemoryDraftStore, type MemoryDraftState } from './memory.ts'
import { createSqliteDraftStore, openDraftDatabase } from './sqlite.ts'

type Step =
  /**
   * `failAt` makes storage fail at that write of the save, or at its commit. With `loseReply` the save
   * goes through and only its answer is lost.
   */
  | { kind: 'save'; input: SaveDraftInput; failAt?: 1 | 2 | 'commit'; loseReply?: true }
  /** Sends `plan` with one of `malformed`. */
  | { kind: 'malformed'; name: string }
  /** Grants or revokes permission to save, from now on. */
  | { kind: 'permit'; allowed: boolean }
  /** Starts the service again. SQLite closes its file and opens it again. Only in written cases. */
  | { kind: 'restart' }

const plan: SaveDraftInput = { draftId: 'D-17', expectedRevision: 0, operationKey: 'op-42', title: 'Plan', body: 'Synthetic' }
const edit: SaveDraftInput = { ...plan, expectedRevision: 1, operationKey: 'op-43', title: 'Budget' }

const malformed: Record<string, Record<string, unknown>> = {
  'blank title': { title: ' \t' },
  'missing title': { title: undefined },
  'numeric body': { body: 42 },
  'revision as text': { expectedRevision: '0' },
  'negative revision': { expectedRevision: -1 },
  'empty key': { operationKey: '' },
  'draft ID of 129': { draftId: 'x'.repeat(129) },
  'unknown field': { extra: true },
  'half a character in the draft ID': { draftId: 'D-\ud800' },
  'half a character in the key': { operationKey: 'op-\ud800' },
  'half a character in the title': { title: 'Plan \ud83d' },
  'half a character in the body': { body: '\ude00 Synthetic' },
}

/** Each participant gets its own copy of the same request, including the bad field. */
function requestFor(step: Extract<Step, { kind: 'save' | 'malformed' }>): SaveDraftInput {
  if (step.kind === 'save') return { ...step.input }
  const change = malformed[step.name]
  if (!change) throw new Error(`unknown malformed input: ${step.name}`)
  return Object.assign({}, plan, change)
}

// ---- What each store shows after a step

interface Stored {
  drafts: unknown[]
  operations: unknown[]
}

const draftRow = z.strictObject({ draft_id: z.string(), revision: z.int(), title: z.string(), body: z.string() })
const operationRow = z.strictObject({ operation_key: z.string(), request: z.string(), revision: z.int() })
const sorted = <T>(map: Map<string, T>) => [...map].toSorted(([a], [b]) => (a < b ? -1 : 1))

/** `connect` is what a restarted service does. What was stored has to outlive it. */
const stores: Record<string, (file?: string) => { connect: () => DraftStore; stored: () => Stored; close: () => void }> = {
  memory() {
    const state: MemoryDraftState = { drafts: new Map(), operations: new Map() }
    return {
      // Stands for a store elsewhere, which keeps running.
      connect: () => createMemoryDraftStore(state),
      stored: () => structuredClone({ drafts: sorted(state.drafts), operations: sorted(state.operations) }),
      close() {},
    }
  },
  sqlite(file) {
    let db = openDraftDatabase(file ?? ':memory:')
    let connected = false
    return {
      connect() {
        if (connected) {
          if (file === undefined) throw new Error('only a database in a file can be opened again')
          db.close()
          db = openDraftDatabase(file)
        }
        connected = true
        return createSqliteDraftStore(db)
      },
      // Strict rows, so that a new column is noticed.
      stored: () => ({
        drafts: db.prepare('SELECT * FROM drafts ORDER BY draft_id').all().map((row) => {
          const { draft_id: draftId, ...rest } = draftRow.parse(row)
          return [draftId, { draftId, ...rest }]
        }),
        operations: db.prepare('SELECT * FROM draft_operations ORDER BY operation_key').all().map((row) => {
          const { operation_key: key, request, revision } = operationRow.parse(row)
          return [key, { request: z.unknown().parse(JSON.parse(request)), revision }]
        }),
      }),
      close: () => db.close(),
    }
  },
}

type Fault = (drafts: Drafts) => Drafts

/** What the caller sees instead of the answer. */
const lost = { threw: 'connection lost' }

function participant(name: string, fault: Fault = (drafts) => drafts, file?: string): Participant<Step> {
  const open = stores[name]
  if (open === undefined) throw new Error(`no store is called ${name}`)
  const { connect, stored, close } = open(file)
  let allowed = true
  let failAt: Extract<Step, { kind: 'save' }>['failAt']
  const start = () => fault(createDrafts(failing(connect(), () => failAt), { maySave: () => allowed }))
  let drafts = start()

  const { events, ...sink } = createMemorySink()
  let ids = 0
  // A fixed clock and counted IDs, so that whole events can be compared.
  const tracer = createTracer({
    now: () => 0, newId: () => `00000000-0000-4000-8000-${String((ids += 1)).padStart(12, '0')}`, sink,
  })
  const send = async (input: SaveDraftInput): Promise<Omit<Observation, 'state'>> => {
    events.length = 0
    const reply = await drafts.saveDraft(input, tracer.begin('draft.save'))
      .catch((error: unknown) => ({ threw: error instanceof Error ? error.message : 'not an error' }))
    return {
      reply,
      effects: {
        committed: events.find(({ event }) => event === 'operation.outcome')?.counters.effects,
        // Memory runs no statements, so it cannot count them.
        trace: events.map(({ counters: { queries: _queries, ...counters }, ...event }) => ({ ...event, counters })),
      },
    }
  }
  const act = async (step: Step): Promise<Omit<Observation, 'state'>> => {
    switch (step.kind) {
      case 'permit':
        allowed = step.allowed
        return { reply: null, effects: { committed: 0, trace: [] } }
      case 'restart':
        drafts = start()
        return { reply: null, effects: { committed: 0, trace: [] } }
      case 'malformed':
        return send(requestFor(step))
      case 'save':
        failAt = step.failAt
        try {
          const seen = await send(requestFor(step))
          return step.loseReply ? { ...seen, reply: lost } : seen
        } finally {
          failAt = undefined
        }
    }
  }
  return {
    async act(step) {
      const seen = await act(step)
      const loaded = [await drafts.loadDraft('D-17'), await drafts.loadDraft('D-18')]
      return { ...seen, state: { ...stored(), loaded } }
    },
    close,
  }
}

function failing(store: DraftStore, failAt: () => 1 | 2 | 'commit' | undefined): DraftStore {
  return {
    ...store,
    transact: (work) => store.transact((tx) => {
      let writes = 0
      const countWrite = () => {
        writes += 1
        if (writes === failAt()) throw new Error('disk full')
      }
      const result = work({
        ...tx,
        putDraft(draft) {
          countWrite()
          tx.putDraft(draft)
        },
        recordOperation(operation) {
          countWrite()
          tx.recordOperation(operation)
        },
      })
      if (writes > 0 && failAt() === 'commit') throw new Error('disk full')
      return result
    }),
  }
}

const implementations = (faults: Record<string, Fault> = {}, file?: string) =>
  Object.fromEntries(Object.keys(stores).map((name) => [name, () => participant(name, faults[name], file)]))

// ---- Independent specification from docs/save-draft.md

/** Each malformed example has one bad field. An unknown field is reported at the root. */
function invalidPath({ draftId, operationKey, expectedRevision, title, body, ...extra }: SaveDraftInput): string | undefined {
  // Text that is not the same after a round trip through UTF-8 cannot be stored as it is.
  const isStorable = (value: string) => Buffer.from(value).toString() === value
  const validId = (id: unknown) => typeof id === 'string' && id.length >= 1 && id.length <= 128 && isStorable(id)
  if (!validId(draftId)) return 'draftId'
  if (!validId(operationKey)) return 'operationKey'
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return 'expectedRevision'
  if (typeof title !== 'string' || title.trim() === '' || title.length > 200 || !isStorable(title)) return 'title'
  if (typeof body !== 'string' || body.length > 100_000 || !isStorable(body)) return 'body'
  return Object.keys(extra).length ? '' : undefined
}

/** A revision is the number of accepted requests for the draft. Nothing else needs to be stored. */
function openHistory(): Participant<Step> {
  const accepted: SaveDraftInput[] = []
  let allowed = true
  const read = (draftId: string) => {
    const versions = accepted.filter((request) => request.draftId === draftId)
    const latest = versions.at(-1)
    return latest && { draftId, revision: versions.length, title: latest.title, body: latest.body }
  }
  const snapshot = () => {
    const loaded = ['D-17', 'D-18'].map(read)
    return {
      loaded,
      drafts: loaded.flatMap((draft) => draft ? [[draft.draftId, draft]] : []),
      operations: accepted.toSorted((a, b) => a.operationKey < b.operationKey ? -1 : 1)
        .map((request) => [request.operationKey, { request, revision: request.expectedRevision + 1 }]),
    }
  }
  const apply = (step: Step): unknown => {
    if (step.kind === 'permit') {
      allowed = step.allowed
      return null
    }
    // Everything accepted is still accepted.
    if (step.kind === 'restart') return null
    const request = requestFor(step)
    const path = invalidPath(request)
    if (path !== undefined) return { ok: false, error: { code: 'invalid_payload', issues: [{ path }] } }
    if (!allowed) return { ok: false, error: { code: 'denied' } }
    const prior = accepted.find((saved) => saved.operationKey === request.operationKey)
    if (prior) return isDeepStrictEqual(request, prior)
      ? { ok: true, revision: prior.expectedRevision + 1 }
      : { ok: false, error: { code: 'operation_conflict' } }
    const currentRevision = read(request.draftId)?.revision ?? 0
    if (request.expectedRevision !== currentRevision) return { ok: false, error: { code: 'stale_revision', currentRevision } }
    if (step.kind === 'save' && step.failAt !== undefined) return { threw: 'disk full' }
    accepted.push(request)
    return { ok: true, revision: currentRevision + 1 }
  }
  return {
    async act(step) {
      const before = accepted.length
      const reply = apply(step)
      const failed = typeof reply === 'object' && reply !== null && 'threw' in reply
      return {
        reply: step.kind === 'save' && step.loseReply ? lost : reply,
        state: snapshot(), effects: { committed: failed ? null : accepted.length - before },
      }
    },
    close() {},
  }
}

const withModel = (faults?: Record<string, Fault>): Comparison<Step> =>
  ({ implementations: implementations(faults), reference: { open: openHistory, comparable } })

// ---- Random steps

// Few distinct values, so that revisions and keys often collide.
const PLAIN = { noNullPrototype: true }
const input = fc.record({
  draftId: fc.constantFrom('D-17', 'D-17', 'D-18'),
  expectedRevision: fc.nat({ max: 2 }),
  operationKey: fc.constantFrom('op-42', 'op-43', 'op-44'),
  title: fc.constantFrom('Plan', 'Budget'),
  body: fc.constant('Synthetic'),
}, PLAIN)
const kind = <const K extends Step['kind']>(name: K) => fc.constant(name)
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 12, arbitrary: fc.record({ kind: kind('save'), input }, PLAIN) },
  // The same save over and over, so that retries meet revoked and restored access.
  { weight: 5, arbitrary: fc.record({ kind: kind('save'), input: fc.constant(plan) }, PLAIN) },
  { weight: 3, arbitrary: fc.record({ kind: kind('save'), input, failAt: fc.constantFrom(1 as const, 2 as const, 'commit' as const) }, PLAIN) },
  { weight: 2, arbitrary: fc.record({ kind: kind('malformed'), name: fc.constantFrom(...Object.keys(malformed)) }, PLAIN) },
  { weight: 2, arbitrary: fc.record({ kind: kind('permit'), allowed: fc.boolean() }, PLAIN) },
)
const steps = fc.array(step, { minLength: 1, maxLength: 16, size: 'max' })

/** From the environment, for a longer run. Anything but a whole number from 1 to `most` is an error. */
const setting = (name: string, fallback: number, most: number) =>
  z.coerce.number().int().min(1).max(most).parse(process.env[name] ?? fallback)
const SEED = setting('FAST_CHECK_SEED', 1, 2 ** 31 - 1)
const RUNS = setting('DIFFERENTIAL_RUNS', 300, 20_000)

/** The smallest steps that show a disagreement. Throws if time runs out first. */
async function search(comparison: Comparison<Step>, seed: number, numRuns = 300): Promise<{ seed: number; steps: Step[]; finding: Finding } | undefined> {
  const property = fc.asyncProperty(steps, async (each) => {
    const found = await compare(comparison, each)
    if (found) throw new Error(describeFinding(found))
  })
  const { failed, interrupted, counterexample } = await fc.check(property, { seed, numRuns, interruptAfterTimeLimit: 90_000, markInterruptAsFailure: true })
  if (interrupted) throw new Error('the search or shrinking was cut short before it finished')
  if (!failed) return undefined
  const smallest = counterexample?.[0]
  const finding = smallest && await compare(comparison, smallest)
  if (!finding) throw new Error('the search was cut short before it finished')
  return { seed, steps: smallest, finding }
}

it('memory and SQLite agree with the independent history after every generated step', async () => {
  expect(await search(withModel(), SEED, RUNS)).toBeUndefined()
}, 120_000)

it('those steps reach every answer a save can give, and a retry on both sides of a revocation', async () => {
  const reached = new Set<string>()
  for (const each of fc.sample(steps, { seed: 1, numRuns: 300 })) {
    const memory = participant('memory')
    const answered = new Set<string>()
    for (const one of each) {
      const { reply, effects } = await memory.act(one)
      if (one.kind === 'permit' || one.kind === 'restart') continue
      const { committed } = z.object({ committed: z.int().nullable() }).parse(effects)
      const result = z.union([
        z.object({ ok: z.literal(true) }).transform(() => (committed === 1 ? 'saved' : 'replayed')),
        z.object({ error: z.object({ code: z.string() }) }).transform(({ error }) => error.code),
        z.object({ threw: z.string() }).transform(({ threw }) => threw),
      ]).parse(reply)
      reached.add(result)
      const request = JSON.stringify(one)
      if (result === 'denied' && answered.has(request)) reached.add('denied retry')
      if (result === 'replayed' && answered.has(`denied ${request}`)) reached.add('retry after access is back')
      if (result === 'saved') answered.add(request)
      if (result === 'denied' && answered.has(request)) answered.add(`denied ${request}`)
    }
    memory.close()
  }
  expect([...reached].toSorted()).toEqual([
    'denied', 'denied retry', 'disk full', 'invalid_payload', 'operation_conflict', 'replayed', 'retry after access is back',
    'saved', 'stale_revision',
  ])
})

// ---- Right answers, written by hand from docs/save-draft.md. Nothing generates or updates them.

interface Expected {
  send: Step
  reply: unknown
  /** Revisions stored by this step, or null when storage failed and nobody can tell. */
  committed: 0 | 1 | null
  /** Everything stored afterwards. */
  state: Stored & { loaded: unknown[] }
}

const empty = { drafts: [], operations: [], loaded: [undefined, undefined] }
const planDraft = { draftId: 'D-17', revision: 1, title: 'Plan', body: 'Synthetic' }
const editDraft = { draftId: 'D-17', revision: 2, title: 'Budget', body: 'Synthetic' }
const planStored = {
  drafts: [['D-17', planDraft]],
  operations: [['op-42', { request: plan, revision: 1 }]],
  loaded: [planDraft, undefined],
}
const editStored = {
  drafts: [['D-17', editDraft]],
  operations: [['op-42', { request: plan, revision: 1 }], ['op-43', { request: edit, revision: 2 }]],
  loaded: [editDraft, undefined],
}
const save = (request: SaveDraftInput, failAt?: 1 | 2 | 'commit'): Extract<Step, { kind: 'save' }> => ({ kind: 'save', input: request, ...(failAt && { failAt }) })
const revision1 = { ok: true, revision: 1 }
const refused = (code: string, details: object = {}) => ({ ok: false, error: { code, ...details } })
const savesPlan: Expected = { send: save(plan), reply: revision1, committed: 1, state: planStored }
const nothing = { committed: 0, state: planStored } as const

const critical: Record<string, Expected[]> = {
  'a retry writes nothing and gets the first answer, even after a later save': [
    savesPlan,
    { send: save(plan), reply: revision1, ...nothing },
    { send: save(edit), reply: { ok: true, revision: 2 }, committed: 1, state: editStored },
    { send: save(plan), reply: revision1, committed: 0, state: editStored },
  ],
  'changed content under a used key is a conflict': [
    savesPlan,
    { send: save({ ...plan, title: 'Budget' }), reply: refused('operation_conflict'), ...nothing },
    { send: save({ ...plan, body: 'Changed' }), reply: refused('operation_conflict'), ...nothing },
    { send: save({ ...plan, draftId: 'D-18' }), reply: refused('operation_conflict'), ...nothing },
  ],
  'an out-of-date or malformed save is refused': [
    { send: save(edit), reply: refused('stale_revision', { currentRevision: 0 }), committed: 0, state: empty },
    savesPlan,
    { send: save({ ...edit, expectedRevision: 0 }), reply: refused('stale_revision', { currentRevision: 1 }), ...nothing },
    { send: { kind: 'malformed', name: 'blank title' }, reply: refused('invalid_payload', { issues: [{ path: 'title' }] }), ...nothing },
  ],
  'a retry is denied after revocation, and answered once access is back': [
    savesPlan,
    { send: { kind: 'permit', allowed: false }, reply: null, ...nothing },
    { send: save(plan), reply: refused('denied'), ...nothing },
    { send: save(edit), reply: refused('denied'), ...nothing },
    { send: save({ ...plan, title: 'Budget' }), reply: refused('denied'), ...nothing },
    { send: { kind: 'permit', allowed: true }, reply: null, ...nothing },
    { send: save(plan), reply: revision1, ...nothing },
  ],
  'a lost answer can be asked for again after a restart and a later save': [
    { send: { ...save(plan), loseReply: true }, reply: lost, committed: 1, state: planStored },
    { send: { kind: 'restart' }, reply: null, ...nothing },
    { send: save(edit), reply: { ok: true, revision: 2 }, committed: 1, state: editStored },
    { send: { kind: 'restart' }, reply: null, committed: 0, state: editStored },
    { send: { kind: 'permit', allowed: false }, reply: null, committed: 0, state: editStored },
    { send: save(plan), reply: refused('denied'), committed: 0, state: editStored },
    { send: { kind: 'permit', allowed: true }, reply: null, committed: 0, state: editStored },
    { send: save({ ...plan, title: 'Budget' }), reply: refused('operation_conflict'), committed: 0, state: editStored },
    { send: save(plan), reply: revision1, committed: 0, state: editStored },
  ],
  'text that cannot be stored as it is gets refused': [
    savesPlan,
    { send: { kind: 'malformed', name: 'half a character in the draft ID' }, reply: refused('invalid_payload', { issues: [{ path: 'draftId' }] }), ...nothing },
    { send: { kind: 'malformed', name: 'half a character in the key' }, reply: refused('invalid_payload', { issues: [{ path: 'operationKey' }] }), ...nothing },
    { send: { kind: 'malformed', name: 'half a character in the title' }, reply: refused('invalid_payload', { issues: [{ path: 'title' }] }), ...nothing },
    { send: { kind: 'malformed', name: 'half a character in the body' }, reply: refused('invalid_payload', { issues: [{ path: 'body' }] }), ...nothing },
  ],
  'a save that storage interrupted keeps nothing and can be sent again': [
    { send: save(plan, 1), reply: { threw: 'disk full' }, committed: null, state: empty },
    { send: save(plan, 2), reply: { threw: 'disk full' }, committed: null, state: empty },
    { send: save(plan, 'commit'), reply: { threw: 'disk full' }, committed: null, state: empty },
    savesPlan,
  ],
}

const invalidCode = z.literal('invalid_payload')
const validationError = z.object({ error: z.object({ code: invalidCode }) })
const issue = z.strictObject({ path: z.string(), message: z.string() }).transform(({ path }) => ({ path }))
const invalidReply = z.strictObject({
  ok: z.literal(false), error: z.strictObject({ code: invalidCode, issues: z.array(issue) }),
})
const outcome = z.object({ committed: z.int().nullable() })

/** The references know the validation paths and committed effects. Stores also compare full traces. */
function comparable({ reply, state, effects }: Observation): Observation {
  const normalized = validationError.safeParse(reply).success
    ? invalidReply.safeParse(reply).data ?? { malformedValidationReply: reply }
    : reply
  return { reply: normalized, state, effects: outcome.parse(effects) }
}

it('ignores only validation wording, and notices a missing message or an extra field', () => {
  const normalized = (issue: object) =>
    comparable({ reply: refused('invalid_payload', { issues: [issue] }), state: null, effects: { committed: 0 } }).reply
  const blank = { path: 'title', message: 'Blank title' }
  expect(normalized(blank)).toEqual(normalized({ ...blank, message: 'Missing text' }))
  expect(normalized(blank)).not.toEqual(normalized({ path: 'title' }))
  expect(normalized(blank)).not.toEqual(normalized({ ...blank, other: true }))
})

/** Plays back written answers, so that a mistake both stores share is still caught. */
const against = (expected: Expected[], faults?: Record<string, Fault>, file?: string): Comparison<Step> => ({
  implementations: implementations(faults, file),
  reference: {
    open() {
      const answers = expected.values()
      return {
        async act() {
          const { value } = answers.next()
          if (value === undefined) throw new Error('there is no written answer for this step')
          return { reply: value.reply, state: value.state, effects: { committed: value.committed } }
        },
        close() {},
      }
    },
    comparable,
  },
})
const sent = (expected: Expected[]) => expected.map(({ send }) => send)

it.each(Object.entries(critical))('both stores give the written answers: %s', async (_name, expected) => {
  const folder = mkdtempSync(join(tmpdir(), 'differential-'))
  try {
    expect(await compare(against(expected, {}, join(folder, 'drafts.sqlite')), sent(expected))).toBeUndefined()
  } finally {
    rmSync(folder, { recursive: true })
  }
})

it.each(Object.entries(critical))('the history gives the written answers: %s', async (_name, expected) => {
  const history = openHistory()
  for (const { send, reply, state, committed } of expected) {
    expect(await history.act(send)).toStrictEqual({ reply, state, effects: { committed } })
  }
})

// ---- Planted mistakes. Each passes the trace on, so that only its own mistake shows.

interface Planted {
  fault: Fault
  /** The written case that must catch it when both stores have it. */
  caughtBy: keyof typeof critical
  /** Where it shows in that case. */
  shared: { step: number; part: keyof Observation }
  /** What `search` prints for seed 1 when only SQLite has it. Do not write these by hand. */
  found: { steps: Step[]; part: keyof Observation }
}

const planted: Record<string, Planted> = {
  'accepts changed content': {
    fault: (drafts) => ({
      ...drafts,
      async saveDraft(request, trace) {
        const result = await drafts.saveDraft(request, trace)
        return !result.ok && result.error.code === 'operation_conflict' ? { ok: true, revision: 1 } : result
      },
    }),
    caughtBy: 'changed content under a used key is a conflict',
    shared: { step: 2, part: 'reply' },
    found: {
      part: 'reply',
      steps: [
        { kind: 'save', input: { draftId: 'D-17', expectedRevision: 0, operationKey: 'op-42', title: 'Plan', body: 'Synthetic' } },
        { kind: 'save', input: { draftId: 'D-17', expectedRevision: 1, operationKey: 'op-42', title: 'Plan', body: 'Synthetic' } },
      ],
    },
  },
  'answers a retry after revocation': {
    fault(drafts) {
      const answers = new Map<string, SaveDraftResult>()
      return {
        ...drafts,
        async saveDraft(request, trace) {
          const result = await drafts.saveDraft(request, trace)
          const key = JSON.stringify(request)
          if (result.ok) answers.set(key, result)
          return answers.get(key) ?? result
        },
      }
    },
    caughtBy: 'a retry is denied after revocation, and answered once access is back',
    shared: { step: 3, part: 'reply' },
    found: {
      part: 'reply',
      steps: [
        { kind: 'save', input: { draftId: 'D-17', expectedRevision: 0, operationKey: 'op-42', title: 'Plan', body: 'Synthetic' } },
        { kind: 'permit', allowed: false },
        { kind: 'save', input: { draftId: 'D-17', expectedRevision: 0, operationKey: 'op-42', title: 'Plan', body: 'Synthetic' } },
      ],
    },
  },
  'writes twice for one save': {
    fault: (drafts) => ({
      ...drafts,
      async saveDraft(request, trace) {
        const result = await drafts.saveDraft(request, trace)
        if (result.ok) {
          await drafts.saveDraft({ ...request, expectedRevision: result.revision, operationKey: `${request.operationKey}-again` })
        }
        return result
      },
    }),
    caughtBy: 'a retry writes nothing and gets the first answer, even after a later save',
    shared: { step: 1, part: 'state' },
    found: {
      part: 'state',
      steps: [{ kind: 'save', input: { draftId: 'D-17', expectedRevision: 0, operationKey: 'op-42', title: 'Plan', body: 'Synthetic' } }],
    },
  },
}

describe.each(Object.entries(planted))('a store that %s', (_name, { fault, caughtBy, shared, found }) => {
  const expected = critical[caughtBy] ?? []

  it('differs from the other store, and the seed finds the same smallest steps', async () => {
    const result = await search({ implementations: implementations({ sqlite: fault }) }, 1)
    expect(result?.steps).toEqual(found.steps)
    expect(result?.finding).toMatchObject({ verdict: 'implementations-differ', step: found.steps.length, part: found.part })
  }, 120_000)

  it('is not caught by comparing the stores when both do it, but is by the written answers', async () => {
    const both = { memory: fault, sqlite: fault }
    expect(await compare({ implementations: implementations(both) }, sent(expected))).toBeUndefined()
    expect(await compare(against(expected, both), sent(expected))).toMatchObject({ verdict: 'shared-wrong-answer', ...shared })
  })

  it('finds and shrinks the shared error with the independent history alone', async () => {
    const result = await search(withModel({ memory: fault, sqlite: fault }), 1)
    expect(result?.steps).toEqual(found.steps)
    expect(result?.finding).toMatchObject({ verdict: 'shared-wrong-answer', step: found.steps.length, part: found.part })
  }, 120_000)

  it('passes on the saved steps once corrected', async () => {
    expect(await compare({ implementations: implementations() }, found.steps)).toBeUndefined()
  })
})
