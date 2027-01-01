/**
 * A stand-in for a browser. SIMULATED: there is no page, no Chromium and no server here, only the real
 * drafts service and editor on an in-memory database. It proves the runner and the reducer, not the product.
 */
import { allowAll, type Drafts, type SaveDraftInput } from '../../domains/drafts/index.ts'
import { createSqliteDrafts, openDraftDatabase } from '../../infra/drafts/sqlite.ts'
import { createIds } from '../../libs/replay/index.ts'
import { openEditor } from '../draft-fixture/editor.ts'
import {
  fingerprint, fixtureFingerprint, type Action, type Build, type Fixture, type Observation, type TrialDriver, type TrialSession,
} from './contract.ts'

export interface SimulatedBuild extends Build {
  /**
   * The planted fault: when title and body both change in one save, the old body is stored. Given the
   * number of the session, from 1, so that a fault can come and go. Kept out of every report.
   */
  losesBody?: (session: number) => boolean
}

export function createSimulatedDriver(builds: readonly SimulatedBuild[]): TrialDriver {
  const newId = createIds()
  let sessions = 0
  return {
    async open({ build, fixture }) {
      const running = builds.find(({ revision }) => revision === build.revision)
      if (!running) throw new Error('no such build')
      sessions += 1
      const { revision, fingerprint: built, losesBody } = running
      return openSession(fixture, {
        build: { revision, fingerprint: built }, fixtureFingerprint: fixtureFingerprint(fixture),
        contextId: `context-${newId()}`, storageId: `storage-${newId()}`,
        client: { kind: 'simulated', driver: 'in-memory-drafts' },
      }, losesBody?.(sessions) ?? false)
    },
  }
}

const STATUS = { saved: 'saved', 'changed elsewhere': 'changed_elsewhere', 'not valid': 'invalid', 'not allowed': 'denied' } as const

async function openSession(fixture: Fixture, identity: TrialSession['identity'], losesBody: boolean): Promise<TrialSession> {
  const db = openDraftDatabase(':memory:')
  const seeder = createSqliteDrafts(db, { maySave: allowAll })
  for (const { draftId, saved } of fixture.drafts) {
    if (saved) await seeder.saveDraft({ draftId, expectedRevision: 0, operationKey: `seed-${draftId}`, ...saved })
  }
  // Counted by the database itself, whatever the service says it did.
  db.exec(`
    CREATE TABLE trial_writes (draft_id TEXT);
    CREATE TRIGGER trial_created AFTER INSERT ON drafts BEGIN INSERT INTO trial_writes VALUES (new.draft_id); END;
    CREATE TRIGGER trial_edited AFTER UPDATE ON drafts BEGIN INSERT INTO trial_writes VALUES (new.draft_id); END;
  `)
  const readStored = (draftId: string) => {
    const row = db.prepare('SELECT title, body FROM drafts WHERE draft_id = ?').get(draftId)
    return row ? { title: String(row['title']), body: String(row['body']) } : null
  }

  let allowed = true
  let dropNext = false
  const startServer = () => createSqliteDrafts(db, { maySave: () => allowed })
  let server = startServer()
  /** What the faulty build made of each save. A retry gets the same. */
  const received = new Map<string, SaveDraftInput>()
  const receive = (input: SaveDraftInput): SaveDraftInput => {
    const before = readStored(input.draftId)
    const known = received.get(input.operationKey)
    if (known) return known
    const isLost = losesBody && input.title !== (before?.title ?? '') && input.body !== (before?.body ?? '')
    const result = isLost ? { ...input, body: before?.body ?? '' } : input
    received.set(input.operationKey, result)
    return result
  }
  const connection: Drafts = {
    loadDraft: (draftId) => server.loadDraft(draftId),
    async saveDraft(input) {
      const result = await server.saveDraft(receive(input))
      if (!dropNext) return result
      dropNext = false
      throw new Error('the answer was lost')
    },
  }

  const newKey = createIds()
  let editor = openEditor(connection, fixture.openDraft, newKey)
  const screen: Observation['screen'] = { draftId: fixture.openDraft, title: '', body: '', message: 'ready' }
  let offersRetry = false
  const show = async (draftId: string) => {
    editor = openEditor(connection, draftId, newKey)
    const draft = await editor.reload()
    Object.assign(screen, { draftId, title: draft?.title ?? '', body: draft?.body ?? '', message: 'ready' })
    offersRetry = false
  }
  const save = async () => {
    screen.message = await editor.save(screen.title, screen.body).then((status) => STATUS[status], () => 'no_answer' as const)
    offersRetry = screen.message === 'no_answer' || screen.message === 'denied'
  }
  await show(fixture.openDraft)

  return {
    identity,
    async perform(action: Action) {
      switch (action.kind) {
        case 'fill':
          screen[action.field] = action.value
          screen.message = 'edited'
          offersRetry = false
          break
        case 'save': await save(); break
        case 'retry':
          if (!offersRetry) return 'unavailable'
          await save()
          break
        case 'select-draft': await show(action.draftId); break
        case 'reload': await show(fixture.openDraft); break
        case 'drop-next-reply': dropNext = true; break
        case 'restart': server = startServer(); break
        case 'revoke': allowed = false; break
        case 'grant': allowed = true; break
      }
      return 'performed'
    },
    async observe(): Promise<Observation> {
      const persisted = Object.fromEntries(fixture.drafts.map(({ draftId }) => [draftId, readStored(draftId)]))
      return { screen: { ...screen }, persisted, writes: db.prepare('SELECT draft_id FROM trial_writes').all().length }
    },
    async close() {
      db.close()
    },
  }
}

/** Made-up revisions: no Git commit has these names. */
const madeUp = (digit: string): Build =>
  ({ revision: digit.repeat(40), fingerprint: fingerprint(`simulated build ${digit}`) })

export const BUILDS = {
  base: madeUp('a'), candidate: madeUp('b'), repaired: madeUp('c'), alreadyBroken: madeUp('d'), intermittent: madeUp('e'),
}

/** The builds of the walkthrough. Only this file knows which of them is broken. */
export const simulatedBuilds: readonly SimulatedBuild[] = [
  BUILDS.base,
  { ...BUILDS.candidate, losesBody: () => true },
  BUILDS.repaired,
  { ...BUILDS.alreadyBroken, losesBody: () => true },
  { ...BUILDS.intermittent, losesBody: (session) => session % 2 === 1 },
]
