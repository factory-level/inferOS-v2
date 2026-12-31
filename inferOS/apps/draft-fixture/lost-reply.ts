/**
 * FAC-550. Run from the repo root with Node 24. Only uses an in-memory database.
 * --broken models a client that reloads and mints a new key after losing the reply.
 */
import assert from 'node:assert/strict'
import { createSqliteDrafts, openDraftDatabase } from '../../infra/drafts/sqlite.ts'
import { openEditor } from './editor.ts'
import type { Drafts, SaveDraftInput } from '../../domains/drafts/index.ts'

const request: SaveDraftInput = {
  draftId: 'D-17',
  operationKey: 'op-42',
  expectedRevision: 0,
  title: 'Field notes',
  body: 'Synthetic example',
}

async function demonstrate(broken: boolean) {
  const db = openDraftDatabase(':memory:')
  try {
    // Count actual inserts and updates independently of the returned revision.
    db.exec(`
      CREATE TABLE effects (revision INTEGER);
      CREATE TRIGGER created AFTER INSERT ON drafts BEGIN
        INSERT INTO effects VALUES (new.revision);
      END;
      CREATE TRIGGER edited AFTER UPDATE ON drafts BEGIN
        INSERT INTO effects VALUES (new.revision);
      END;
    `)
    let authorized = true
    const drafts = createSqliteDrafts(db, { maySave: () => authorized })
    let key = 42
    let drop = true
    const transport: Drafts = {
      loadDraft: drafts.loadDraft,
      async saveDraft(input) {
        const result = await drafts.saveDraft(input)
        const outcome = result.ok ? `revision ${result.revision}` : result.error.code
        const writes = db.prepare('SELECT revision FROM effects').all().length
        console.log(`${input.operationKey} | ${outcome} | writes ${writes}`)
        assert.equal(writes, 1, 'retry must leave exactly one committed draft write')
        if (drop) {
          drop = false
          throw new Error('acknowledgement lost')
        }
        return result
      },
    }
    const editor = openEditor(transport, request.draftId, () => `op-${key++}`)
    const save = () => editor.save(request.title, request.body)
    console.log('D-17 | disposable SQLite | no external calls')
    await assert.rejects(save(), /acknowledgement lost/)
    console.log('Reply lost. Retrying…')
    // Reload discards an unconfirmed request. Saving afterwards starts a new operation.
    if (broken) await editor.reload()
    assert.equal(await save(), 'saved')
    assert.equal(key, 43, 'the retry must reuse op-42')

    async function step(label: string, input: SaveDraftInput, expected: string) {
      const result = await transport.saveDraft(input)
      assert.equal(result.ok ? 'saved' : result.error.code, expected, label)
    }
    await step('changed body', { ...request, body: 'Another edit' }, 'operation_conflict')
    await step('stale base', { ...request, operationKey: 'op-44' }, 'stale_revision')
    await step('blank title', { ...request, title: '' }, 'invalid_payload')
    authorized = false
    await step('revoked retry', request, 'denied')
    assert.equal(db.prepare('SELECT operation_key FROM draft_operations').all().length, 1)
    assert.deepEqual(await drafts.loadDraft(request.draftId), {
      draftId: request.draftId,
      title: request.title,
      body: request.body,
      revision: 1,
    })
    console.log('PASS | one stored revision and one operation')
  } finally {
    db.close()
  }
}

const args = process.argv.slice(2)
if (args.length > 1 || (args.length === 1 && args[0] !== '--broken')) {
  throw new Error('Expected no arguments or --broken')
}
await demonstrate(args[0] === '--broken')
