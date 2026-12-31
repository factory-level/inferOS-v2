/**
 * What every drafts implementation must do, as cases that any test runner can run. Expected
 * values are written out by hand; nothing here calls the code that computes them.
 */
import assert from 'node:assert/strict'
import type { Drafts, SaveDraftInput, SaveDraftResult } from '../../domains/drafts/index.ts'

/** One fresh, empty implementation under test. */
export interface ContractSession {
  drafts: Drafts
  /** Makes the nth storage write from now fail, once. */
  failOnWrite(n: number): void
  /** Stops allowing saves from now on. */
  denySaves(): void
  /** Everything stored, for comparing before and after. */
  snapshot(): unknown
  close(): void
}

export interface ContractCase {
  name: string
  run(session: ContractSession): Promise<void>
}

const first: SaveDraftInput = {
  draftId: 'draft-1',
  expectedRevision: 0,
  operationKey: 'save-1',
  title: 'First title',
  body: 'First body',
}
const second: SaveDraftInput = {
  ...first,
  expectedRevision: 1,
  operationKey: 'save-2',
  title: 'Second title',
}

const saved = (revision: number): SaveDraftResult => ({ ok: true, revision })
const stale = (currentRevision: number): SaveDraftResult => ({
  ok: false,
  error: { code: 'stale_revision', currentRevision },
})

/** Payloads as they might arrive from outside, with the field each must be refused for. */
const invalidPayloads: { field: string; json: string }[] = [
  { field: 'title', json: JSON.stringify({ ...second, title: '   ' }) },
  { field: 'title', json: JSON.stringify({ ...second, title: 'x'.repeat(201) }) },
  { field: 'title', json: JSON.stringify({ ...second, title: undefined }) },
  { field: 'body', json: JSON.stringify({ ...second, body: 42 }) },
  { field: 'draftId', json: JSON.stringify({ ...second, draftId: '' }) },
  { field: 'operationKey', json: JSON.stringify({ ...second, operationKey: '' }) },
  { field: 'expectedRevision', json: JSON.stringify({ ...second, expectedRevision: -1 }) },
  { field: 'expectedRevision', json: JSON.stringify({ ...second, expectedRevision: 1.5 }) },
  { field: 'expectedRevision', json: JSON.stringify({ ...second, expectedRevision: '1' }) },
]

export const draftsContract: ContractCase[] = [
  {
    name: 'a first save creates revision 1',
    async run({ drafts }) {
      assert.deepEqual(await drafts.saveDraft(first), saved(1))
      assert.deepEqual(await drafts.loadDraft('draft-1'), {
        draftId: 'draft-1',
        revision: 1,
        title: 'First title',
        body: 'First body',
      })
      assert.equal(await drafts.loadDraft('another-draft'), undefined)
    },
  },
  {
    name: 'a save based on the current revision replaces the draft',
    async run({ drafts }) {
      await drafts.saveDraft(first)
      assert.deepEqual(await drafts.saveDraft(second), saved(2))
      assert.deepEqual(await drafts.loadDraft('draft-1'), {
        draftId: 'draft-1',
        revision: 2,
        title: 'Second title',
        body: 'First body',
      })
    },
  },
  {
    name: 'a stale revision is refused and writes nothing',
    async run(session) {
      const { drafts } = session
      await drafts.saveDraft(first)
      await drafts.saveDraft(second)
      const late = { ...second, operationKey: 'save-late', title: 'Late title' }
      await assertNoWrite(session, late, stale(2))
    },
  },
  {
    name: 'a revision for a draft that does not exist is refused and writes nothing',
    async run(session) {
      await assertNoWrite(session, second, stale(0))
    },
  },
  {
    name: 'an invalid payload is refused, names the field and writes nothing',
    async run({ drafts, snapshot }) {
      // A caller holding outside data. It must be refused at run time, whatever the types say.
      const untyped: { saveDraft(input: unknown): Promise<SaveDraftResult> } = drafts
      await drafts.saveDraft(first)
      const before = snapshot()
      for (const { field, json } of invalidPayloads) {
        const result = await untyped.saveDraft(JSON.parse(json))
        assert(!result.ok && result.error.code === 'invalid_payload', `accepted a bad ${field}`)
        assert.deepEqual(result.error.issues.map(({ path }) => path), [field])
        assert.deepEqual(snapshot(), before)
      }
    },
  },
  {
    name: 'a retry returns the first result and writes nothing, even after later saves',
    async run(session) {
      const { drafts } = session
      await drafts.saveDraft(first)
      await assertNoWrite(session, first, saved(1))
      await drafts.saveDraft(second)
      await assertNoWrite(session, first, saved(1))
    },
  },
  {
    name: 'reusing a key for a different save is refused and writes nothing',
    async run(session) {
      await session.drafts.saveDraft(first)
      const conflict: SaveDraftResult = { ok: false, error: { code: 'operation_conflict' } }
      const changes: Partial<SaveDraftInput>[] = [
        { draftId: 'draft-2' },
        { expectedRevision: 1 },
        { title: 'Other title' },
        { body: 'Other body' },
      ]
      for (const change of changes) {
        await assertNoWrite(session, { ...first, ...change }, conflict)
      }
    },
  },
  {
    name: 'a denied save writes nothing and cannot replay an earlier result',
    async run(session) {
      await session.drafts.saveDraft(first)
      session.denySaves()
      const denied: SaveDraftResult = { ok: false, error: { code: 'denied' } }
      await assertNoWrite(session, second, denied)
      await assertNoWrite(session, first, denied)
    },
  },
  {
    name: 'a refused save does not use up its key',
    async run({ drafts }) {
      assert.deepEqual(await drafts.saveDraft(second), stale(0))
      await drafts.saveDraft(first)
      assert.deepEqual(await drafts.saveDraft(second), saved(2))
    },
  },
  {
    name: 'a storage failure at any write leaves nothing behind and can be retried',
    async run({ drafts, failOnWrite, snapshot }) {
      let input = first
      for (let write = 1; ; write += 1) {
        assert(write <= 20, 'the save never got past the injected failure')
        const before = snapshot()
        failOnWrite(write)
        const failed = await drafts.saveDraft(input).then(() => false, () => true)
        // The save finished before reaching this write, so every write has been tried.
        if (!failed) {
          assert(write > 1, 'the injected failure never reached a write')
          return
        }
        assert.deepEqual(snapshot(), before, `write ${write} failed but left data behind`)
        assert.deepEqual(await drafts.saveDraft(input), saved(write))
        input = { ...first, expectedRevision: write, operationKey: `save-${write + 1}` }
      }
    },
  },
  {
    name: 'only one of two saves at once wins',
    async run({ drafts }) {
      await drafts.saveDraft(first)
      const results = await Promise.all([
        drafts.saveDraft({ ...second, operationKey: 'left' }),
        drafts.saveDraft({ ...second, operationKey: 'right' }),
      ])
      assert.deepEqual(results.filter(({ ok }) => ok), [saved(2)])
      assert.deepEqual(results.filter(({ ok }) => !ok), [stale(2)])
    },
  },
]

async function assertNoWrite(
  { drafts, snapshot }: ContractSession,
  input: SaveDraftInput,
  expected: SaveDraftResult,
): Promise<void> {
  const before = snapshot()
  assert.deepEqual(await drafts.saveDraft(input), expected)
  assert.deepEqual(snapshot(), before)
}
