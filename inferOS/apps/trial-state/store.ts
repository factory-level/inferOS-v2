import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { inTransaction } from '../../infra/sqlite/transaction.ts'
import { claim, requireSameClaim, type Baseline, type Claim } from './identity.ts'

const SCHEMA = `
  CREATE TABLE holder (id INTEGER PRIMARY KEY CHECK (id = 1), claim TEXT, writes INTEGER NOT NULL) STRICT;
  CREATE TABLE records (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE grants (name TEXT PRIMARY KEY, allowed INTEGER NOT NULL) STRICT;
  CREATE TABLE services (name TEXT PRIMARY KEY, answer TEXT NOT NULL) STRICT;
  CREATE TABLE calls (seq INTEGER PRIMARY KEY, service TEXT NOT NULL, operation TEXT NOT NULL, allowed INTEGER NOT NULL) STRICT;
`

/** All that an attempt has stored. `writes` counts record writes since the baseline. */
export const trialState = z.strictObject({
  writes: z.int().min(0),
  records: z.record(z.string(), z.string()),
  grants: z.record(z.string(), z.boolean()),
  /** What was asked of the fake services, refused calls included. */
  calls: z.array(z.strictObject({ service: z.string(), operation: z.string(), allowed: z.boolean() })),
})
export type TrialState = z.infer<typeof trialState>

/** One attempt's private data. Every operation checks the claim in the transaction that does the work. */
export interface TrialStore {
  read(key: string): string | undefined
  write(key: string, value: string): void
  revoke(grant: string): void
  /** The scripted answer, or undefined if the grant is missing or revoked. Either way it is in the ledger. */
  call(service: string, operation: string): string | undefined
  state(): TrialState
  replace(state: TrialState): void
  close(): void
}

const parseJson = z.string().transform((text): unknown => JSON.parse(text))
const holderRow = z.object({ claim: parseJson.pipe(claim).nullable(), writes: z.number() })
const flag = z.union([z.literal(0), z.literal(1)]).transform((value) => value === 1)
const recordRows = z.array(z.object({ key: z.string(), value: z.string() }))
const grantRows = z.array(z.object({ name: z.string(), allowed: flag }))
const callRows = z.array(z.object({ service: z.string(), operation: z.string(), allowed: flag }))
const textRow = z.object({ text: z.string() }).optional()

function connect(file: string, mode: 'rw' | 'rwc'): DatabaseSync {
  const url = pathToFileURL(file)
  url.searchParams.set('mode', mode)
  return new DatabaseSync(url, { timeout: 5_000 })
}

function fill(db: DatabaseSync, { writes, records, grants, calls }: TrialState): void {
  db.exec('DELETE FROM records; DELETE FROM grants; DELETE FROM calls')
  db.prepare('UPDATE holder SET writes = ?').run(writes)
  const record = db.prepare('INSERT INTO records (key, value) VALUES (?, ?)')
  for (const [key, value] of Object.entries(records)) record.run(key, value)
  const grant = db.prepare('INSERT INTO grants (name, allowed) VALUES (?, ?)')
  for (const [name, allowed] of Object.entries(grants)) grant.run(name, Number(allowed))
  const call = db.prepare('INSERT INTO calls (service, operation, allowed) VALUES (?, ?, ?)')
  for (const { service, operation, allowed } of calls) call.run(service, operation, Number(allowed))
}

/** Creates the database of a new attempt, holding the baseline and belonging to `holder`. */
export function createStore(file: string, holder: Claim, { records, grants, services }: Baseline): void {
  const db = connect(file, 'rwc')
  try {
    inTransaction(db, () => {
      db.exec(SCHEMA)
      db.prepare('INSERT INTO holder (id, claim, writes) VALUES (1, ?, 0)').run(JSON.stringify(holder))
      const service = db.prepare('INSERT INTO services (name, answer) VALUES (?, ?)')
      for (const [name, answer] of Object.entries(services)) service.run(name, answer)
      fill(db, { writes: 0, records, grants, calls: [] })
    })
  } finally {
    db.close()
  }
}

/** Takes the database from its holder, so that a connection left open can no longer write. */
export function sealStore(file: string): void {
  const db = connect(file, 'rw')
  try {
    db.exec('UPDATE holder SET claim = NULL')
  } finally {
    db.close()
  }
}

/** Opens an existing database. It never creates one, so a removed attempt cannot come back. */
export function openStore(file: string, held: Claim): TrialStore {
  const db = connect(file, 'rw')
  const guarded = <T>(work: (writes: number) => T): T => inTransaction(db, () => {
    const holder = holderRow.parse(db.prepare('SELECT claim, writes FROM holder').get())
    // A sealed database has no holder. Any session differs from the nil one.
    requireSameClaim(held, holder.claim ?? { ...held, sessionId: '00000000-0000-0000-0000-000000000000' })
    return work(holder.writes)
  })
  try {
    guarded(() => undefined)
  } catch (error) {
    db.close()
    throw error
  }
  return {
    read: (key) => guarded(() =>
      textRow.parse(db.prepare('SELECT value AS text FROM records WHERE key = ?').get(key))?.text),
    write: (key, value) => guarded(() => {
      db.prepare('INSERT OR REPLACE INTO records (key, value) VALUES (?, ?)').run(key, value)
      db.exec('UPDATE holder SET writes = writes + 1')
    }),
    revoke: (grant) => guarded(() => void db.prepare('UPDATE grants SET allowed = 0 WHERE name = ?').run(grant)),
    call: (service, operation) => guarded(() => {
      const answer = textRow.parse(db.prepare(`SELECT answer AS text FROM services JOIN grants USING (name)
        WHERE name = ? AND allowed = 1`).get(service))?.text
      db.prepare('INSERT INTO calls (service, operation, allowed) VALUES (?, ?, ?)')
        .run(service, operation, Number(answer !== undefined))
      return answer
    }),
    state: () => guarded((writes) => ({
      writes,
      records: Object.fromEntries(recordRows.parse(db.prepare('SELECT key, value FROM records ORDER BY key').all())
        .map(({ key, value }) => [key, value])),
      grants: Object.fromEntries(grantRows.parse(db.prepare('SELECT name, allowed FROM grants ORDER BY name').all())
        .map(({ name, allowed }) => [name, allowed])),
      calls: callRows.parse(db.prepare('SELECT service, operation, allowed FROM calls ORDER BY seq').all()),
    })),
    replace: (state) => guarded(() => fill(db, state)),
    close: () => db.close(),
  }
}
