import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSqliteDrafts, openDraftDatabase } from '../../infra/drafts/sqlite.ts'
import { draftFormFields } from '../draft-form/generated/form-fields.ts'
import type { Chromium } from './browser.ts'
import { CONTROLS, MESSAGES, messageOf } from './feature-map.ts'
import { pageSource } from './journey.ts'
import { main } from './main.ts'
import { observe, readOutcomes } from './observer.ts'

// The journey itself needs Chromium, so it is not part of these tests. They keep its parts honest.

let folder = ''
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'draft-journey-test-')) })
afterEach(() => {
  rmSync(folder, { recursive: true, force: true })
  vi.restoreAllMocks()
  process.exitCode = undefined
})

const screenFile = (name: string) => readFileSync(join(import.meta.dirname, '../draft-screen', name), 'utf8')

it('names only controls that the page has', () => {
  const html = screenFile('index.html')
  const names = Object.values(CONTROLS).map(({ name }) => name)
  const labels: string[] = draftFormFields.map(({ label }) => label)
  expect(names.filter((name) => !labels.includes(name) && !html.includes(`>${name}<`))).toEqual([])
})

it('expects only messages that the page can show', () => {
  const source = screenFile('client.ts').replace('${draft.revision}', '1')
  const texts = Object.entries(MESSAGES).filter(([id]) => id !== 'opened-2').map(([, { text }]) => text)
  expect(texts.filter((text) => !source.includes(text))).toEqual([])
})

it('accepts a message only in its own region and alone', () => {
  expect(messageOf('Saved.', '')).toBe('saved')
  expect(messageOf('', MESSAGES.lost.text)).toBe('lost')
  expect(messageOf('', 'Saved.')).toBe('unexpected')
  expect(messageOf('Saved.', MESSAGES.lost.text)).toBe('unexpected')
  expect(messageOf('', '')).toBe('unexpected')
})

it('counts committed writes over its own connection, and a refused save as none', async () => {
  const database = join(folder, 'drafts.sqlite')
  const db = openDraftDatabase(database)
  const observer = observe(database)
  const drafts = createSqliteDrafts(db, { maySave: (id) => id === 'D-17' })
  const save = { draftId: 'D-17', expectedRevision: 0, operationKey: 'op-42', title: 'T', body: 'B' }
  expect(observer.read('D-17')).toEqual({ draft: undefined, writes: 0, receipts: 0 })
  await drafts.saveDraft(save)
  await drafts.saveDraft(save)
  await drafts.saveDraft({ ...save, draftId: 'D-18', operationKey: 'op-43' })
  expect(observer.read('D-17')).toEqual({ draft: { revision: 1, title: 'T', body: 'B' }, writes: 1, receipts: 1 })
  observer.close()
  db.close()
})

it('reads no outcomes from a missing trace and refuses one it does not know', () => {
  const trace = join(folder, 'decisions.jsonl')
  expect(readOutcomes(trace)).toEqual([])
  writeFileSync(trace, '{"event":"operation.outcome"}\n')
  expect(() => readOutcomes(trace)).toThrow()
})

it('plants the late answer by removing one guard from the page, and nothing otherwise', () => {
  const source = screenFile('client.ts')
  const guards = (text: string) => text.split('if (view !== current)').length - 1
  const plain = pageSource(undefined)('draft-screen/client.ts', source)
  expect(guards(pageSource('late-answer')('draft-screen/client.ts', source))).toBe(guards(plain) - 1)
  expect(pageSource('detached-save')('draft-screen/client.ts', source)).toBe(plain)
  expect(() => pageSource('late-answer')('draft-screen/client.ts', 'export {}')).toThrow('no longer holds')
})

it('gives no verdict when the browser cannot start or the arguments are wrong', async () => {
  const printed = vi.spyOn(console, 'error').mockImplementation(() => {})
  const broken: Chromium = { async launch() { throw new Error(`no file at ${folder}`) } }
  for (const [args, text] of [[['corrected', '--out', folder], 'Chromium did not start'], [['unknown'], 'usage:']] as const) {
    await main(broken, [...args])
    expect(process.exitCode).toBe(2)
    const line = String(printed.mock.lastCall)
    expect(line).toContain(`Draft journey: no verdict. ${text}`)
    expect(line).not.toContain(folder)
  }
})
