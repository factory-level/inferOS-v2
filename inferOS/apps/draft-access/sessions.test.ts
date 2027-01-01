import { isDeepStrictEqual } from 'node:util'
import { beforeEach, describe, expect, it } from 'vitest'
import type { SaveDraftInput, SaveDraftResult } from '../../domains/drafts/index.ts'
import type { Adapter } from '../../infra/draft-access/storage.ts'
import { openEditor } from '../draft-fixture/editor.ts'
import { openWorkspace } from './workspace.ts'

const A = 'account-a'
const B = 'account-b'
const seed: SaveDraftInput = {
  draftId: 'D-17', expectedRevision: 0, operationKey: 'op-42', title: 'Synthetic draft', body: 'workspace-one-marker',
}
const id = seed.draftId
const change = { ...seed, expectedRevision: 1, operationKey: 'op-43', body: 'second-account-marker' }
const denied = { ok: false, error: { code: 'denied' } }

/** Replay the same scenario with a faulty client cache, then with the ordinary session. */
async function retryAfterRevocation(adapter: Adapter, cacheSuccess: boolean) {
  const workspace = openWorkspace(adapter, A)
  try {
    const owner = workspace.session(A)
    const writer = workspace.session(B)
    await owner.saveDraft(seed)
    owner.share(id, B, 'writer')
    let cached: SaveDraftResult | undefined
    const submit = async () => {
      if (cacheSuccess && cached?.ok) return cached
      cached = await writer.saveDraft(change)
      return cached
    }
    expect(await submit()).toEqual({ ok: true, revision: 2 })
    owner.share(id, B, null)
    const before = await workspace.snapshot()
    const retry = await submit()
    const { audit } = workspace.reviewer.forAccount(B)
    return {
      visible: retry.ok ? 'saved' : retry.error.code,
      refusals: audit.filter(({ status }) => status === 'refused').length,
      unchanged: isDeepStrictEqual(before, await workspace.snapshot()),
    }
  } finally {
    workspace.close()
  }
}

describe.each(['memory', 'sqlite'] as const)('%s sessions', (adapter) => {
  let one: ReturnType<typeof openWorkspace>
  let two: ReturnType<typeof openWorkspace>
  beforeEach(async () => {
    one = openWorkspace(adapter, A)
    two = openWorkspace(adapter, B)
    expect(await one.session(A).saveDraft(seed)).toEqual({ ok: true, revision: 1 })
    expect(await two.session(B).saveDraft({ ...seed, body: 'workspace-two-marker' })).toEqual({ ok: true, revision: 1 })
    return () => {
      one.close()
      two.close()
    }
  })

  it('isolates records, views and traces even when workspace and account keys coincide', async () => {
    const owner = one.session(A)
    const writer = one.session(B)
    const home = two.session(B)
    expect(await owner.loadDraft(id)).toMatchObject({ body: seed.body })
    expect(await home.loadDraft(id)).toMatchObject({ body: 'workspace-two-marker' })
    const otherState = await two.snapshot()
    const otherJournal = two.reviewer.forAccount(B)
    expect(await writer.loadDraft(id)).toBeUndefined()
    expect(writer.displayedDraft()).toBeUndefined()
    expect(writer.listDrafts()).toEqual([])
    expect(await owner.saveDraft({ ...seed, draftId: 'D-99', operationKey: 'own', body: 'private-marker' })).toMatchObject({ ok: true })
    expect(owner.share(id, B, 'writer')).toBe(true)
    const ownerJournal = one.reviewer.forAccount(A)
    const before = await one.snapshot()
    expect(writer.listDrafts()).toEqual([id])
    expect(await writer.loadDraft('D-99')).toBeUndefined()
    expect(await writer.saveDraft({ ...change, draftId: 'D-99' })).toEqual(denied)
    expect(await writer.replay(seed)).toEqual(denied)
    expect(await writer.replay(change)).toEqual(denied)
    expect(await one.snapshot()).toStrictEqual(before)

    const sameKey = { ...change, operationKey: seed.operationKey }
    expect(await writer.saveDraft(sameKey)).toEqual({ ok: true, revision: 2 })
    expect(await writer.replay(sameKey)).toEqual({ ok: true, revision: 2 })
    expect(one.reviewer.forAccount(A)).toEqual(ownerJournal)
    expect(await owner.replay(seed)).toEqual({ ok: true, revision: 1 })
    expect((await owner.loadDraft(id))?.body).toBe(change.body)
    expect(owner.listDrafts()).toEqual(['D-17', 'D-99'])
    expect(await two.snapshot()).toStrictEqual(otherState)
    expect(two.reviewer.forAccount(B)).toEqual(otherJournal)
    expect(home.displayedDraft()?.body).toBe('workspace-two-marker')

    expect(home.share(id, A, 'writer')).toBe(true)
    const visitor = two.session(A)
    expect(await visitor.replay(seed)).toEqual(denied)
    expect(await visitor.saveDraft(sameKey)).toEqual({ ok: true, revision: 2 })
    expect(await visitor.replay(sameKey)).toEqual({ ok: true, revision: 2 })
    expect(await owner.replay(seed)).toEqual({ ok: true, revision: 1 })
  })

  it('checks an open editor and a fresh session after revocation, then replays only after regrant', async () => {
    const owner = one.session(A)
    const writer = one.session(B)
    const editor = openEditor(writer, id, () => 'editor-attempt')
    expect(owner.share(id, B, 'writer')).toBe(true)
    expect(await writer.saveDraft(change)).toEqual({ ok: true, revision: 2 })
    expect((await editor.reload())?.revision).toBe(2)
    expect(writer.displayedDraft()?.body).toBe(change.body)
    expect(await owner.saveDraft({ ...seed, operationKey: 'later', expectedRevision: 2 })).toEqual({ ok: true, revision: 3 })

    expect(owner.share(id, B, null)).toBe(true)
    const before = await one.snapshot()
    expect(writer.displayedDraft()).toBeUndefined()
    expect(await editor.save('Synthetic edit', 'pending-marker')).toBe('not allowed')
    expect(await editor.reload()).toBeUndefined()
    for (const current of [writer, one.session(B)]) {
      expect(current.displayedDraft()).toBeUndefined()
      expect(current.listDrafts()).toEqual([])
      expect(await current.loadDraft(id)).toBeUndefined()
      expect(await current.saveDraft(change)).toEqual(denied)
      expect(await current.replay(change)).toEqual(denied)
      expect(current.share(id, B, 'writer')).toBe(false)
    }
    expect(await one.snapshot()).toStrictEqual(before)
    expect(owner.share(id, B, 'reader')).toBe(true)
    expect((await writer.loadDraft(id))?.revision).toBe(3)
    expect(await writer.replay(change)).toEqual(denied)
    expect(await writer.saveDraft(change)).toEqual(denied)

    expect(owner.share(id, B, 'writer')).toBe(true)
    const restored = await one.snapshot()
    expect(await writer.saveDraft(change)).toEqual({ ok: true, revision: 2 })
    expect(await one.session(B).replay(change)).toEqual({ ok: true, revision: 2 })
    expect(await one.snapshot()).toStrictEqual(restored)
    expect((await owner.loadDraft(id))?.revision).toBe(3)
    const outcomes = one.reviewer.forAccount(B).traces.filter(({ event }) => event === 'operation.outcome')
    expect(outcomes.slice(-2).map(({ reason, counters }) => [reason, counters.effects])).toEqual([
      ['replayed', 0], ['replayed', 0],
    ])
    expect(one.reviewer.forAccount(B).audit.slice(-2).map(({ reason }) => reason)).toEqual(['replayed', 'replayed'])
  })

  it('keeps an already accepted save but refuses the next attempt', async () => {
    const owner = one.session(A)
    const writer = one.session(B)
    expect(owner.share(id, B, 'writer')).toBe(true)
    const accepted = writer.saveDraft(change)
    expect(owner.share(id, B, null)).toBe(true)
    expect(await accepted).toEqual({ ok: true, revision: 2 })
    const committed = await one.snapshot()
    expect(await writer.saveDraft(change)).toEqual(denied)
    expect(await one.snapshot()).toStrictEqual(committed)
    expect((await owner.loadDraft(id))?.body).toBe(change.body)
  })

  it('does not restore a stale page or deliver a read pending across a change of grant', async () => {
    const owner = one.session(A)
    const reader = one.session(B)
    owner.share(id, B, 'reader')
    await reader.loadDraft(id)
    const pending = one.session(B).loadDraft(id)
    owner.share(id, B, null)
    owner.share(id, B, 'reader')
    expect(await pending).toBeUndefined()
    expect(reader.displayedDraft()).toBeUndefined()
    expect((await reader.loadDraft(id))?.body).toBe(seed.body)
  })

  it('keeps validation, conflicts, stale revisions and the full key length in the draft service', async () => {
    const owner = one.session(A)
    const key = 'k'.repeat(128)
    const input = { ...change, operationKey: key }
    expect(await owner.saveDraft(input)).toEqual({ ok: true, revision: 2 })
    const before = await one.snapshot()
    expect(await owner.replay(input)).toEqual({ ok: true, revision: 2 })
    expect(await owner.replay({ ...input, body: 'other' })).toEqual({ ok: false, error: { code: 'operation_conflict' } })
    expect(await owner.saveDraft({ ...change, operationKey: key + 'x' })).toMatchObject({ error: { code: 'invalid_payload' } })
    expect(await owner.saveDraft({ ...change, operationKey: 'cut \ud83d' })).toMatchObject({ error: { code: 'invalid_payload' } })
    expect(await owner.saveDraft(change)).toEqual({ ok: false, error: { code: 'stale_revision', currentRevision: 2 } })
    expect(await one.snapshot()).toStrictEqual(before)
  })

  it('catches the planted cached success and confirms the corrected retry is denied without a write', async () => {
    const planted = await retryAfterRevocation(adapter, true)
    const corrected = await retryAfterRevocation(adapter, false)
    expect(planted).toEqual({ visible: 'saved', refusals: 0, unchanged: true })
    expect(corrected).toEqual({ visible: 'denied', refusals: 1, unchanged: true })
  })
})
