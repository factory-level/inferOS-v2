import { expect, it } from 'vitest'
import { allowAll } from '../../domains/drafts/index.ts'
import { createMemoryDrafts } from '../../infra/drafts/memory.ts'
import { saveForm } from './save-form.ts'

// Expected values are written out here, never read from the spec or the generated files.
const target = { draftId: 'notes', expectedRevision: 0, operationKey: 'save-1' }

it('saves a draft', async () => {
  const drafts = createMemoryDrafts({ maySave: allowAll })
  expect(await saveForm(drafts, target, { title: 'Notes', body: 'Hello' })).toEqual({ ok: true, revision: 1 })
  expect(await drafts.loadDraft('notes')).toMatchObject({ title: 'Notes', body: 'Hello' })
})

it('accepts the longest title and body that drafts accept', async () => {
  const values = { title: 'a'.repeat(200), body: 'b'.repeat(100_000) }
  expect(await saveForm(createMemoryDrafts({ maySave: allowAll }), target, values)).toEqual({ ok: true, revision: 1 })
})

it.each([
  { field: 'title', values: { title: 'a'.repeat(201), body: '' }, message: 'Title is over 200 characters' },
  { field: 'body', values: { title: 'Notes', body: 'b'.repeat(100_001) }, message: 'Body is over 100000 characters' },
])('refuses a $field that is too long, and saves nothing', async ({ field, values, message }) => {
  const drafts = createMemoryDrafts({ maySave: allowAll })
  expect(await saveForm(drafts, target, values)).toEqual({ ok: false, problems: [{ field, message }] })
  expect(await drafts.loadDraft('notes')).toBeUndefined()
})

it('suggests a title when it is blank', async () => {
  const drafts = createMemoryDrafts({ maySave: allowAll })
  await saveForm(drafts, target, { title: ' ', body: '\nBuy milk\nand eggs' })
  expect(await drafts.loadDraft('notes')).toMatchObject({ title: 'Buy milk' })
})
