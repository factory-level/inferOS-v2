/** What has been recorded, in one SQLite file inside the folder the caller names. */
import { existsSync, lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { inTransaction } from '../../infra/sqlite/transaction.ts'
import { decision, receipt, type Decision, type Receipt } from './schema.ts'

const FILE = 'bug-intake.sqlite'
/** Marks the file as ours. */
const APPLICATION_ID = 0x42554731
const SCHEMA = `
  CREATE TABLE cases (
    case_id TEXT PRIMARY KEY,
    root_reference TEXT NOT NULL UNIQUE,
    linear_id TEXT NOT NULL UNIQUE,
    workflow_run_id TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL,
    manifest_digest TEXT NOT NULL,
    evidence_digest TEXT NOT NULL,
    decision TEXT NOT NULL
  ) STRICT;
  CREATE TABLE jobs (
    symptom_key TEXT PRIMARY KEY,
    case_id TEXT NOT NULL UNIQUE REFERENCES cases (case_id),
    receipt TEXT NOT NULL
  ) STRICT;
  PRAGMA application_id = ${APPLICATION_ID};
`

const caseRow = z.strictObject({
  caseId: z.string(), rootReference: z.string(), linearId: z.string(), workflowRunId: z.string(),
  status: z.enum(['open', 'decided']), manifestDigest: z.string(), evidenceDigest: z.string(), decision: z.string(),
})
export type StoredCase = Omit<z.infer<typeof caseRow>, 'decision'> & { decision: Decision }
type CaseIds = Pick<StoredCase, 'caseId' | 'rootReference' | 'linearId' | 'workflowRunId'>

const receiptRow = z.strictObject({ receipt: z.string() })
const countRow = z.strictObject({ count: z.int() })

export type Ledger = ReturnType<typeof openLedger>

/** Opens the ledger in `folder`, which must already exist and hold nothing else. */
export function openLedger(folder: string) {
  const path = join(folder, FILE)
  if (!lstatSync(folder).isDirectory()) throw new Error('the ledger folder is not a plain folder')
  // Another process may be creating the same ledger now, so its files are allowed, journal included.
  if (readdirSync(folder).some((entry) => !entry.startsWith(FILE)) || (existsSync(path) && !lstatSync(path).isFile())) {
    throw new Error('the ledger folder holds something else')
  }
  const db = new DatabaseSync(path, { timeout: 5_000 })
  try {
    inTransaction(db, () => {
      const { application_id: id } = z.object({ application_id: z.int() }).parse(db.prepare('PRAGMA application_id').get())
      if (id === APPLICATION_ID) return
      const { count } = countRow.parse(db.prepare('SELECT count(*) AS count FROM sqlite_schema').get())
      if (id !== 0 || count > 0) throw new Error('the database in the ledger folder is not a bug intake ledger')
      db.exec(SCHEMA)
    })
  } catch (error) {
    db.close()
    throw error
  }

  const findCases = db.prepare(`
    SELECT case_id AS caseId, root_reference AS rootReference, linear_id AS linearId, workflow_run_id AS workflowRunId,
      status, manifest_digest AS manifestDigest, evidence_digest AS evidenceDigest, decision
    FROM cases WHERE case_id = ? OR root_reference = ? OR linear_id = ? OR workflow_run_id = ?
  `)
  const putCase = db.prepare(`
    INSERT INTO cases VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (case_id) DO UPDATE SET status = excluded.status, manifest_digest = excluded.manifest_digest,
      evidence_digest = excluded.evidence_digest, decision = excluded.decision
  `)
  const jobBySymptom = db.prepare('SELECT receipt FROM jobs WHERE symptom_key = ?')
  const jobByCase = db.prepare('SELECT receipt FROM jobs WHERE case_id = ?')
  const addJob = db.prepare('INSERT INTO jobs VALUES (?, ?, ?)')
  const countJobs = db.prepare('SELECT count(*) AS count FROM jobs')

  const readReceipt = (row: unknown): Receipt | null => {
    const found = receiptRow.optional().parse(row)
    return found ? receipt.parse(JSON.parse(found.receipt)) : null
  }

  return {
    /** Another process cannot record anything between the reads and the writes in `work`. */
    transact: <T>(work: () => T) => inTransaction(db, work),
    /** Every case that shares any of these IDs. */
    findCases: ({ caseId, rootReference, linearId, workflowRunId }: CaseIds): StoredCase[] =>
      findCases.all(caseId, rootReference, linearId, workflowRunId).map((row) => {
        const stored = caseRow.parse(row)
        return { ...stored, decision: decision.parse(JSON.parse(stored.decision)) }
      }),
    putCase(entry: StoredCase) {
      putCase.run(entry.caseId, entry.rootReference, entry.linearId, entry.workflowRunId, entry.status,
        entry.manifestDigest, entry.evidenceDigest, JSON.stringify(entry.decision))
    },
    findJobBySymptom: (symptomKey: string) => readReceipt(jobBySymptom.get(symptomKey)),
    findJobByCase: (caseId: string) => readReceipt(jobByCase.get(caseId)),
    addJob(symptomKey: string, job: Receipt) {
      addJob.run(symptomKey, job.caseId, JSON.stringify(receipt.parse(job)))
    },
    countJobs: () => countRow.parse(countJobs.get()).count,
    close: () => db.close(),
  }
}
