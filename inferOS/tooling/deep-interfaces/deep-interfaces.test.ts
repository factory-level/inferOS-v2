import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { draftsContract } from './contract.ts'
import { allowAll } from '../../domains/drafts/index.ts'
import { createSqliteDrafts, openDraftDatabase } from '../../infra/drafts/sqlite.ts'
import { checkEntryPoints } from './check-entry-points.ts'
import { runContract } from './run-contract.ts'
import { implementations, knownBad } from './subjects.ts'

describe.each(Object.entries(implementations))('drafts contract on %s', (_name, open) => {
  it.each(draftsContract)('$name', async ({ run }) => {
    const session = open()
    try {
      await run(session)
    } finally {
      session.close()
    }
  })
})

describe('the contract catches broken implementations', () => {
  it.each(Object.entries(knownBad))('%s', async (_name, { open, caughtBy }) => {
    const failed = (await runContract(draftsContract, open)).filter(({ failure }) => failure !== undefined)
    expect(failed.map(({ name }) => name)).toEqual(expect.arrayContaining(caughtBy))
  })
})

it('keeps saves from two connections to one database apart', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'drafts-'))
  const connect = () => openDraftDatabase(join(folder, 'drafts.db'))
  const connections = [connect(), connect()] as const
  try {
    const left = createSqliteDrafts(connections[0], { maySave: allowAll })
    const right = createSqliteDrafts(connections[1], { maySave: allowAll })
    const edit = { draftId: 'notes', expectedRevision: 0, title: 'Notes', body: '' }
    expect(await left.saveDraft({ ...edit, operationKey: 'left' })).toEqual({ ok: true, revision: 1 })
    expect(await right.saveDraft({ ...edit, operationKey: 'right' })).toEqual({
      ok: false,
      error: { code: 'stale_revision', currentRevision: 1 },
    })
    expect(await right.saveDraft({ ...edit, operationKey: 'left' })).toEqual({ ok: true, revision: 1 })
  } finally {
    for (const connection of connections) connection.close()
    rmSync(folder, { recursive: true })
  }
})

describe('entry point check', () => {
  it('passes on our own code', () => {
    const { scanned, violations } = checkEntryPoints(join(import.meta.dirname, '../..'))
    expect(scanned).toBeGreaterThan(0)
    expect(violations).toEqual([])
  })

  it('reports a caller that reaches inside a domain', () => {
    const { violations } = checkEntryPoints(join(import.meta.dirname, 'fixtures/reaches-inside'))
    expect(violations).toEqual([
      { file: 'apps/copies-the-sequence.ts', line: 3, imported: 'domains/drafts/steps.ts' },
    ])
  })
})
