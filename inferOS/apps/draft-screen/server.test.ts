import { mkdtempSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { text } from 'node:stream/consumers'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { readExport } from '../../infra/decision-trace/sinks.ts'
import { startDraftScreen, type DraftScreen } from './server.ts'

let folder = ''
let screen: DraftScreen
beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'inferos-draft-screen-'))
  screen = await startDraftScreen({
    database: join(folder, 'drafts.sqlite'), trace: join(folder, 'trace.jsonl'),
    toJavaScript: (path) => `// ${path}`,
  })
})
afterEach(async () => {
  await screen.close()
  rmSync(folder, { recursive: true, force: true })
})

// Not `fetch`: Codex's sandbox sends that to a proxy, even for this machine.
const ask = (path: string, body?: string) => new Promise<{ status: number | undefined; body: string }>((resolve, reject) => {
  request(new URL(path, screen.url), { method: body === undefined ? 'GET' : 'POST' }, (response) => {
    text(response).then((content) => resolve({ status: response.statusCode, body: content }), reject)
  }).on('error', reject).end(body)
})

const input = { draftId: 'D-17', expectedRevision: 0, operationKey: 'op-42', title: 'Notes', body: 'one' }
const save = (account: string, changes = {}) => ask(`/save?as=${account}`, JSON.stringify({ ...input, ...changes }))
const stored = { draftId: 'D-17', revision: 1, title: 'Notes', body: 'one' }

it('serves the page with the fields of the draft form, and its two modules', async () => {
  const page = await ask('/draft-screen/')
  expect(page.body).toContain('<label for="draft">Draft</label>\n  <select id="draft"')
  expect(page.body).toContain('<label for="title">Title</label>\n  <input id="title" autocomplete="off" maxlength="200" readonly required>')
  expect(page.body).toContain('<label for="body">Body</label>\n  <textarea id="body" autocomplete="off" maxlength="100000" readonly>')
  for (const [id, label] of [['save', 'Save'], ['retry', 'Try again'], ['reload', 'Reload draft']]) {
    expect(page.body.match(new RegExp(`<button id="${id}"[^>]*>${label}</button>`, 'g'))).toHaveLength(1)
  }
  expect(await ask('/draft-screen/client.ts')).toEqual({ status: 200, body: '// draft-screen/client.ts' })
  expect(await ask('/draft-fixture/editor.ts')).toEqual({ status: 200, body: '// draft-fixture/editor.ts' })
  expect(await ask('/draft-screen/server.ts?as=ada')).toEqual({ status: 404, body: '' })
})

it('reserves op-42 for the first Ada page only, including when the server opens an existing file', async () => {
  const key = 'data-first-key="op-42"'
  expect((await ask('/draft-screen/?as=ben')).body).not.toContain(key)
  expect((await ask('/draft-screen/')).body).toContain(key)
  expect((await ask('/draft-screen/?as=ada')).body).not.toContain(key)
  expect((await save('ada')).status).toBe(200)
  const second = await startDraftScreen({
    database: join(folder, 'drafts.sqlite'), trace: join(folder, 'second.jsonl'), toJavaScript: () => '',
  })
  try {
    expect((await ask(second.url)).body).not.toContain(key)
  } finally {
    await second.close()
  }
})

it('saves for one account and refuses the other', async () => {
  expect(JSON.parse((await save('ben')).body)).toEqual({ ok: false, error: { code: 'denied' } })
  expect((await ask('/draft-screen/')).body).toContain('data-first-key="op-42"')
  expect(JSON.parse((await ask('/drafts/D-17?as=ada')).body)).toBeNull()
  expect(JSON.parse((await save('ada')).body)).toEqual({ ok: true, revision: 1 })
  const outcomes = readExport(join(folder, 'trace.jsonl'))
    .filter(({ event, operation }) => event === 'operation.outcome' && operation === 'draft.save')
  expect(outcomes.map(({ retryOf }) => retryOf)).toEqual([null, null])
  expect(JSON.parse((await ask('/drafts/D-17?as=ada')).body)).toEqual(stored)
  screen.allow('ada', 'D-17', false)
  expect(JSON.parse((await save('ada', { expectedRevision: 1, operationKey: 'op-43' })).body)).toEqual({ ok: false, error: { code: 'denied' } })
})

it('carries out a save whose answer is lost, and links the retry to it', async () => {
  screen.loseNextAnswer()
  await expect(save('ada')).rejects.toThrow('socket hang up')
  expect(JSON.parse((await ask('/drafts/D-17?as=ada')).body)).toEqual(stored)
  expect(JSON.parse((await save('ada')).body)).toEqual({ ok: true, revision: 1 })
  expect(screen.saveRequests()).toBe(2)

  const saves = readExport(join(folder, 'trace.jsonl'))
    .filter(({ event, operation }) => event === 'operation.outcome' && operation === 'draft.save')
  expect(saves.map(({ reason, counters }) => [reason, counters.effects])).toEqual([['ok', 1], ['replayed', 0]])
  expect(saves[1]?.retryOf).toBe(saves[0]?.correlationId)
})

it('observes one committed draft write across a lost answer, denied retry and successful replay', async () => {
  // The observer counts writes even if the new row is identical to the previous one.
  const observer = new DatabaseSync(join(folder, 'drafts.sqlite'))
  try {
    observer.exec(`
      CREATE TABLE observed_writes (revision INTEGER);
      CREATE TRIGGER count_inserts AFTER INSERT ON drafts BEGIN
        INSERT INTO observed_writes VALUES (NEW.revision);
      END;
      CREATE TRIGGER count_updates AFTER UPDATE ON drafts BEGIN
        INSERT INTO observed_writes VALUES (NEW.revision);
      END;
    `)
    const check = () => {
      expect(observer.prepare('SELECT draft_id AS draftId, title, body, revision FROM drafts').all()).toEqual([stored])
      expect(observer.prepare('SELECT operation_key, revision FROM draft_operations').all())
        .toEqual([{ operation_key: 'op-42', revision: 1 }])
      expect(observer.prepare('SELECT revision FROM observed_writes').all()).toEqual([{ revision: 1 }])
    }
    screen.loseNextAnswer()
    await expect(save('ada')).rejects.toThrow('socket hang up')
    check()
    screen.allow('ada', 'D-17', false)
    expect(JSON.parse((await save('ada')).body)).toEqual({ ok: false, error: { code: 'denied' } })
    check()
    screen.allow('ada', 'D-17', true)
    expect(JSON.parse((await save('ada')).body)).toEqual({ ok: true, revision: 1 })
    expect(screen.saveRequests()).toBe(3)
    check()
  } finally {
    observer.close()
  }
})

it('holds back one load until it is released', async () => {
  const held = Promise.withResolvers<void>()
  const release = screen.holdNextLoad('D-18', held.resolve)
  let answered = false
  const plan = ask('/drafts/D-18?as=ada').then(() => { answered = true })
  await held.promise
  await ask('/drafts/D-17?as=ada')
  expect(answered).toBe(false)
  release()
  await plan
})

it('refuses an unknown account and a save that is not one', async () => {
  expect(await ask('/draft-screen/?as=eve')).toEqual({ status: 400, body: '' })
  expect(await ask('/drafts/D-17?as=eve')).toEqual({ status: 400, body: '' })
  expect(await ask('/save?as=ada', '{"draftId":1}')).toEqual({ status: 400, body: '' })
  expect(await save('ada', { extra: true })).toEqual({ status: 400, body: '' })
  expect(await save('ada', { draftId: 'D-19' })).toEqual({ status: 400, body: '' })
  expect(JSON.parse((await ask('/drafts/D-17?as=ada')).body)).toBeNull()
  expect(JSON.parse((await save('ada', { title: ' ' })).body)).toMatchObject({
    ok: false, error: { code: 'invalid_payload', issues: [{ path: 'title' }] },
  })
})

it('serves an optimized copy instead of the source files', async () => {
  const built = await startDraftScreen({
    database: join(folder, 'built.sqlite'), trace: join(folder, 'built.jsonl'), toJavaScript: () => 'source',
    built: { html: '<form><!-- fields --></form>', files: new Map([['assets/a.js', 'small'], ['assets/a.css', 'style']]) },
  })
  try {
    const get = (path: string) => ask(new URL(path, built.url).href)
    expect((await get('/draft-screen/')).body).toContain('<form><label for="title">')
    expect(await get('/assets/a.js')).toEqual({ status: 200, body: 'small' })
    expect(await get('/assets/a.css')).toEqual({ status: 200, body: 'style' })
    expect((await get('/draft-screen/client.ts?as=ada')).status).toBe(404)
  } finally {
    await built.close()
  }
})

it('repeats op-42 without a write, refuses it with other content, and denies it after revocation', async () => {
  expect(JSON.parse((await save('ada')).body)).toEqual({ ok: true, revision: 1 })
  expect(JSON.parse((await save('ada')).body)).toEqual({ ok: true, revision: 1 })
  expect(JSON.parse((await save('ada', { body: 'two' })).body)).toEqual({ ok: false, error: { code: 'operation_conflict' } })
  screen.allow('ada', 'D-17', false)
  expect(JSON.parse((await save('ada')).body)).toEqual({ ok: false, error: { code: 'denied' } })
  expect(JSON.parse((await ask('/drafts/D-17?as=ada')).body)).toEqual(stored)
})
