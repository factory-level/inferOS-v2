import type { DatabaseSync } from 'node:sqlite'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { allowAll, type Drafts, type DraftsOptions } from '../../domains/drafts/index.ts'
import { createTracer } from '../../libs/decision-trace/index.ts'
import { createMemorySink, systemSources } from '../../infra/decision-trace/sinks.ts'
import { createMemoryDrafts } from '../../infra/drafts/memory.ts'
import { createSqliteDrafts, openDraftDatabase } from '../../infra/drafts/sqlite.ts'
import { openEditor } from './editor.ts'
import { importDrafts } from './import.ts'

const implementations: { name: string; open: (options: DraftsOptions) => Drafts }[] = [
  { name: 'memory', open: createMemoryDrafts },
  { name: 'sqlite', open: (options) => createSqliteDrafts(openDraftDatabase(':memory:'), options) },
]

const keys = (prefix: string) => {
  let count = 0
  return () => `${prefix}-${(count += 1)}`
}

/** The first save goes through, but its answer never arrives. */
function loseFirstAnswer(drafts: Drafts): Drafts {
  let loseAnswer = true
  return {
    ...drafts,
    async saveDraft(input, trace) {
      const result = await drafts.saveDraft(input, trace)
      if (loseAnswer) {
        loseAnswer = false
        throw new Error('connection lost')
      }
      return result
    },
  }
}

// Checked by tsc: leaving out the permission must not compile.
it('makes whoever builds the service decide who may save', () => {
  type Options = { maySave: (draftId: string) => boolean }
  expectTypeOf(createMemoryDrafts).parameters.toEqualTypeOf<[Options]>()
  expectTypeOf(createSqliteDrafts).parameters.toEqualTypeOf<[DatabaseSync, Options]>()
})

describe.each(implementations)('callers on $name', ({ open }) => {
  it('lets the editor save, notice another change, reload and save again', async () => {
    const drafts = open({ maySave: allowAll })
    const mine = openEditor(drafts, 'notes', keys('mine'))
    const theirs = openEditor(drafts, 'notes', keys('theirs'))

    expect(await mine.save('Notes', 'one')).toBe('saved')
    expect(await mine.save('  ', 'one')).toBe('not valid')
    await theirs.reload()
    expect(await theirs.save('Notes', 'two')).toBe('saved')
    expect(await mine.save('Notes', 'three')).toBe('changed elsewhere')
    expect(await mine.reload()).toMatchObject({ revision: 2, body: 'two' })
    expect(await mine.save('Notes', 'three')).toBe('saved')
    expect(await drafts.loadDraft('notes')).toMatchObject({ revision: 3, body: 'three' })
  })

  it('lets the editor retry when the answer to a save was lost', async () => {
    const drafts = open({ maySave: allowAll })
    const editor = openEditor(loseFirstAnswer(drafts), 'notes', keys('edit'))

    await expect(editor.save('Notes', 'one')).rejects.toThrow('connection lost')
    expect(await editor.save('Notes', 'one')).toBe('saved')
    expect(await drafts.loadDraft('notes')).toMatchObject({ revision: 1, body: 'one' })
  })

  it('keeps the key of a denied retry, so the same save succeeds once access is back', async () => {
    let allowed = true
    const drafts = open({ maySave: () => allowed })
    const editor = openEditor(loseFirstAnswer(drafts), 'notes', keys('edit'))

    await expect(editor.save('Notes', 'one')).rejects.toThrow('connection lost')
    allowed = false
    expect(await editor.save('Notes', 'one')).toBe('not allowed')
    allowed = true
    expect(await editor.save('Notes', 'one')).toBe('saved')
    expect(await drafts.loadDraft('notes')).toMatchObject({ revision: 1, body: 'one' })
  })

  it('traces what the editor showed, and links its retries', async () => {
    let allowed = true
    const { events, ...sink } = createMemorySink()
    const tracer = createTracer(systemSources(sink))
    const drafts = open({ maySave: () => allowed })
    const editor = openEditor(loseFirstAnswer(drafts), 'notes', keys('edit'), tracer)

    await expect(editor.save('Notes', 'one')).rejects.toThrow('connection lost')
    allowed = false
    await editor.save('Notes', 'one')
    allowed = true
    await editor.save('Notes', 'one')
    await editor.save(' ', 'one')
    await editor.reload()

    const shown = events.filter(({ event }) => event === 'outcome.visible')
    expect(shown).toMatchObject([
      { status: 'unknown', reason: 'no_response', retryOf: null, counters: { effects: 1 } },
      { status: 'refused', reason: 'denied', retryOf: shown[0]?.correlationId, counters: { effects: 0 } },
      { status: 'succeeded', reason: 'ok', retryOf: shown[1]?.correlationId, counters: { effects: 0 } },
      { status: 'refused', reason: 'invalid_payload', retryOf: null },
    ])
    expect(events.at(-1)).toMatchObject({ operation: 'draft.load', event: 'operation.outcome' })
    expect(events.filter(({ event }) => event === 'invariant.failed')).toEqual([])
  })

  it('does not let a caller change storage through a loaded draft', async () => {
    const drafts = open({ maySave: allowAll })
    await openEditor(drafts, 'notes', keys('edit')).save('Notes', 'one')
    const loaded = await drafts.loadDraft('notes')
    if (loaded) Object.assign(loaded, { revision: 99, title: 'Changed without a save' })
    expect(await drafts.loadDraft('notes')).toEqual({ draftId: 'notes', revision: 1, title: 'Notes', body: 'one' })
  })

  it('tells the editor when saving is not allowed', async () => {
    const drafts = open({ maySave: (draftId) => draftId !== 'locked' })

    expect(await openEditor(drafts, 'locked', keys('edit')).save('Notes', 'one')).toBe('not allowed')
    expect(await openEditor(drafts, 'notes', keys('edit')).save('Notes', 'one')).toBe('saved')
    expect(await drafts.loadDraft('locked')).toBeUndefined()
  })

  it('lets the import run twice and leaves existing drafts alone', async () => {
    const drafts = open({ maySave: allowAll })
    await openEditor(drafts, 'notes', keys('edit')).save('Notes', 'mine')
    const file = JSON.stringify([
      { id: 'notes', title: 'Notes', text: 'imported' },
      { id: 'plan', title: 'Plan', text: 'imported' },
      { id: 'untitled', title: '', text: 'imported' },
    ])
    const expected = {
      imported: ['plan'],
      skipped: [
        { id: 'notes', reason: 'stale_revision' },
        { id: 'untitled', reason: 'invalid_payload' },
      ],
    }

    expect(await importDrafts(drafts, 'batch-1', file)).toEqual(expected)
    expect(await importDrafts(drafts, 'batch-1', file)).toEqual(expected)
    expect(await drafts.loadDraft('notes')).toMatchObject({ revision: 1, body: 'mine' })
    expect(await drafts.loadDraft('plan')).toMatchObject({ revision: 1, body: 'imported' })
  })
})
