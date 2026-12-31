/** Random use of a drafts implementation, checked against the model after every step. */
import assert from 'node:assert/strict'
import * as fc from 'fast-check'
import type { Drafts, SaveDraftInput } from '../../domains/drafts/index.ts'
import type { ContractSession } from '../deep-interfaces/contract.ts'
import { createDraftModel } from './model.ts'

export type Step =
  | { kind: 'save'; input: SaveDraftInput }
  /** Sends an earlier input again, exactly or with one field changed. */
  | { kind: 'again'; which: number; change: Partial<SaveDraftInput> }
  /** Sends one of `invalidChanges`. */
  | { kind: 'invalid'; name: string }
  /** Takes away permission to save, for the rest of the run. */
  | { kind: 'deny' }

const DRAFT_IDS = ['draft-1', 'draft-2']

const valid: SaveDraftInput = {
  draftId: 'draft-1', expectedRevision: 0, operationKey: 'invalid', title: 'Title', body: 'Body',
}

/** Each makes `valid` invalid in one way. `field` is the path the refusal must name. */
const invalidChanges: Record<string, { field: string; message?: string; change: Record<string, unknown> }> = {
  'empty draftId': { field: 'draftId', change: { draftId: '' } },
  'draftId of 129': { field: 'draftId', change: { draftId: 'x'.repeat(129) } },
  'empty operationKey': { field: 'operationKey', change: { operationKey: '' } },
  'operationKey of 129': { field: 'operationKey', change: { operationKey: 'x'.repeat(129) } },
  'negative revision': { field: 'expectedRevision', change: { expectedRevision: -1 } },
  'fractional revision': { field: 'expectedRevision', change: { expectedRevision: 0.5 } },
  'revision as text': { field: 'expectedRevision', change: { expectedRevision: '0' } },
  'empty title': { field: 'title', change: { title: '' } },
  'blank title': { field: 'title', message: 'Title cannot be blank', change: { title: ' \t\n' } },
  'title of 201': { field: 'title', change: { title: 'x'.repeat(201) } },
  'missing title': { field: 'title', change: { title: undefined } },
  'body of 100001': { field: 'body', change: { body: 'x'.repeat(100_001) } },
  'numeric body': { field: 'body', change: { body: 42 } },
  'unknown field': { field: '', change: { extra: true } },
}

// Plain objects, as a caller sends and as a saved regression holds.
const PLAIN = { noNullPrototype: true }

// Few distinct values, so that drafts, revisions and keys often collide.
const input = fc.record({
  draftId: fc.constantFrom(...DRAFT_IDS),
  expectedRevision: fc.nat({ max: 3 }),
  operationKey: fc.constantFrom('key-1', 'key-2', 'key-3', 'key-4', 'key-5'),
  title: fc.constantFrom('A', 'Two words'),
  body: fc.constantFrom('', 'text'),
}, PLAIN)

const change: fc.Arbitrary<Partial<SaveDraftInput>> = fc.constantFrom(
  {}, { draftId: 'draft-2' }, { expectedRevision: 1 }, { title: 'Changed' }, { body: 'changed' },
)

const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 10, arbitrary: fc.record({ kind: fc.constant('save' as const), input }, PLAIN) },
  { weight: 4, arbitrary: fc.record({ kind: fc.constant('again' as const), which: fc.nat({ max: 9 }), change }, PLAIN) },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('invalid' as const), name: fc.constantFrom(...Object.keys(invalidChanges)),
    }, PLAIN),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('deny' as const) }, PLAIN) },
)

/** Whatever is asked of it, and in any order, an implementation does what the model does. */
export const matchesModel = (open: () => ContractSession) =>
  fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 12, size: 'max' }), (steps) => runSteps(open, steps))

/** Throws if a fresh session differs from the model at any step. */
export async function runSteps(open: () => ContractSession, steps: readonly Step[]): Promise<void> {
  const session = open()
  try {
    await compare(session, steps)
  } finally {
    session.close()
  }
}

async function compare({ drafts, denySaves }: ContractSession, steps: readonly Step[]): Promise<void> {
  const model = createDraftModel()
  const sent: SaveDraftInput[] = []
  for (const each of steps) {
    if (each.kind === 'deny') {
      denySaves()
      model.deny()
    } else if (each.kind === 'invalid') {
      await assertRefused(drafts, each.name)
    } else {
      const next = each.kind === 'save' ? each.input : repeat(sent, each)
      // Nothing has been sent yet, so there is nothing to send again.
      if (next === undefined) continue
      sent.push(next)
      assert.deepEqual(await drafts.saveDraft(next), model.save(next))
    }
    for (const draftId of DRAFT_IDS) {
      assert.deepEqual(await drafts.loadDraft(draftId), model.load(draftId))
    }
  }
}

function repeat(sent: readonly SaveDraftInput[], step: Extract<Step, { kind: 'again' }>): SaveDraftInput | undefined {
  const earlier = sent[step.which % sent.length]
  return earlier && { ...earlier, ...step.change }
}

async function assertRefused(drafts: Drafts, name: string): Promise<void> {
  const invalid = invalidChanges[name]
  assert(invalid, `unknown invalid change: ${name}`)
  const result = await drafts.saveDraft(Object.assign({}, valid, invalid.change))
  assert(!result.ok && result.error.code === 'invalid_payload', `${name} was not refused as invalid`)
  assert.deepEqual(result.error.issues.map(({ path }) => path), [invalid.field], name)
  if (invalid.message !== undefined) assert.equal(result.error.issues[0]?.message, invalid.message)
  assert(result.error.issues.every(({ message }) => message !== ''), `${name} was refused without a message`)
}
