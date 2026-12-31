/**
 * The acceptance test for each requirement in docs/requirements/save-draft.json. Expected answers
 * are written out by hand. Import only types from the code under test, so that changing the code
 * cannot change what is expected of it.
 */
import assert from 'node:assert/strict'
import type { SaveDraftInput, SaveDraftResult } from '../../domains/drafts/index.ts'
import type { ContractSession } from '../deep-interfaces/contract.ts'
import type { AcceptanceTests } from './check.ts'

const plan: SaveDraftInput = {
  draftId: 'draft-1',
  expectedRevision: 0,
  operationKey: 'key-1',
  title: 'Plan',
  body: 'Buy milk',
}
/** A valid next save, once `plan` is saved. */
const edit: SaveDraftInput = { ...plan, expectedRevision: 1, operationKey: 'key-2', body: 'Buy bread' }
const savedPlan = { draftId: 'draft-1', revision: 1, title: 'Plan', body: 'Buy milk' }

export const saveDraftTests: AcceptanceTests<ContractSession> = {
  'DRAFT-001': async (session) => {
    const { drafts } = session
    assert.deepEqual(await drafts.saveDraft(plan), { ok: true, revision: 1 }, 'the first save failed')
    await answersWithoutWriting(session, plan, { ok: true, revision: 1 })
    assert.deepEqual(await drafts.loadDraft('draft-1'), savedPlan, 'the retry changed the draft')

    const other = { ...plan, draftId: 'sent-together', operationKey: 'key-together' }
    const answers = await Promise.all([other, other, other].map((input) => drafts.saveDraft(input)))
    assert.deepEqual(answers.map(({ ok }) => ok), [true, true, true], 'a save sent three times at once was refused')
    assert.equal((await drafts.loadDraft('sent-together'))?.revision, 1, 'a save sent three times at once saved more than once')

    // Storage fails partway through a save, so the caller cannot tell whether it went through.
    const interrupted = { ...plan, draftId: 'interrupted', operationKey: 'key-interrupted' }
    session.failOnWrite(2)
    await drafts.saveDraft(interrupted).catch(() => {})
    session.failOnWrite(Infinity)
    assert.deepEqual(
      await drafts.saveDraft(interrupted), { ok: true, revision: 1 }, 'a retry after a storage failure did not save once')
    assert.equal((await drafts.loadDraft('interrupted'))?.revision, 1, 'a retry after a storage failure saved more than once')
  },

  'DRAFT-002': async (session) => {
    await session.drafts.saveDraft(plan)
    const conflict: SaveDraftResult = { ok: false, error: { code: 'operation_conflict' } }
    await answersWithoutWriting(session, { ...plan, title: 'Budget' }, conflict)
    await answersWithoutWriting(session, { ...plan, body: 'Buy bread' }, conflict)
    await answersWithoutWriting(session, { ...plan, draftId: 'budget' }, conflict)
    assert.deepEqual(await session.drafts.loadDraft('draft-1'), savedPlan, 'the conflict changed the draft')
  },

  'DRAFT-003': async (session) => {
    await session.drafts.saveDraft(plan)
    const stale: SaveDraftResult = { ok: false, error: { code: 'stale_revision', currentRevision: 1 } }
    await answersWithoutWriting(session, { ...edit, expectedRevision: 0 }, stale)
    await answersWithoutWriting(session, { ...edit, expectedRevision: 2 }, stale)
    await answersWithoutWriting(session, { ...edit, title: '   ' }, 'invalid_payload')
    await answersWithoutWriting(session, { ...edit, expectedRevision: 0.5 }, 'invalid_payload')
    await answersWithoutWriting(session, { ...edit, operationKey: '' }, 'invalid_payload')
  },

  'DRAFT-004': async (session) => {
    await session.drafts.saveDraft(plan)
    session.denySaves()
    const denied: SaveDraftResult = { ok: false, error: { code: 'denied' } }
    await answersWithoutWriting(session, edit, denied)
    await answersWithoutWriting(session, { ...plan, draftId: 'new', operationKey: 'key-new' }, denied)
    await answersWithoutWriting(session, plan, denied)
  },
}

/**
 * Sends a save that must be answered without any write, even one that would change nothing.
 * `expected` is the whole answer, or only the error code when the details are free to vary.
 */
async function answersWithoutWriting(
  { drafts, failOnWrite, snapshot }: ContractSession,
  input: SaveDraftInput,
  expected: SaveDraftResult | 'invalid_payload',
): Promise<void> {
  const before = snapshot()
  failOnWrite(1)
  let answer: SaveDraftResult
  try {
    answer = await drafts.saveDraft(input)
  } catch (error) {
    throw new Error(`expected ${describe(expected)}, but it tried to write or crashed: ${String(error)}`, { cause: error })
  } finally {
    failOnWrite(Infinity)
  }
  const relevant = typeof expected === 'string' && !answer.ok ? answer.error.code : answer
  assert.deepEqual(relevant, expected, `expected ${describe(expected)}, but got ${describe(relevant)}`)
  assert.deepEqual(snapshot(), before, 'stored data changed')
}

const describe = (answer: unknown) => JSON.stringify(answer)
