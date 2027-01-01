/** Turns the candidate off after it has saved, restarts, and tries the same operation on the current path. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SaveDraftInput } from '../../domains/drafts/index.ts'
import { createMemorySink } from '../../infra/decision-trace/sinks.ts'
import { openDraftDatabase } from '../../infra/drafts/sqlite.ts'
import { createTracer } from '../../libs/decision-trace/index.ts'
import { createIds } from '../../libs/replay/index.ts'
import { pathFor, readFlag, type FlagState, type Path } from '../../libs/rollout/index.ts'
import { openPath, type Candidate } from './paths.ts'

const FLAG = 'drafts.read-ahead'
const CANARY: FlagState = { state: 'canary', percent: 50 }
const first: SaveDraftInput = { draftId: 'D-17', expectedRevision: 0, operationKey: 'op-42', title: 'Synthetic draft', body: 'one ' }

export interface RollbackStep {
  step: string
  path: Path
  answer: string
  /** What is stored afterwards. */
  revision: number
  operations: number
}

export interface RollbackRecord {
  schema: 'rollback-rehearsal/v1'
  candidate: Candidate
  steps: RollbackStep[]
  /** Each answer that is not the expected one. Empty for a good run. */
  problems: string[]
}

export async function rehearseRollback(candidate: Candidate = 'healthy'): Promise<RollbackRecord> {
  const person = ['fake-001', 'fake-002', 'fake-003', 'fake-004', 'fake-005', 'fake-006']
    .find((name) => pathFor(CANARY, FLAG, name) === 'candidate')
  if (person === undefined) throw new Error('nobody is in the canary, so nothing was tried')
  const folder = mkdtempSync(join(tmpdir(), 'rollback-'))
  const open = () => openDraftDatabase(join(folder, 'drafts.sqlite'))
  let db = open()
  let allowed = true
  let flags: unknown = { [FLAG]: CANARY }
  const tracer = createTracer({ now: () => 0, newId: createIds(), sink: createMemorySink() })
  const steps: RollbackStep[] = []
  const problems: string[] = []

  const submit = async (step: string, input: SaveDraftInput, expected: string, stored: [revision: number, operations: number]) => {
    const path = pathFor(readFlag(flags, FLAG), FLAG, person)
    const result = await openPath(path, db, { maySave: () => allowed, candidate })(input, tracer.begin('draft.save'))
    const answer = result.ok ? `saved as revision ${result.revision}` : result.error.code
    const revision = Number(db.prepare('SELECT revision FROM drafts WHERE draft_id = ?').get(input.draftId)?.['revision'] ?? 0)
    const operations = db.prepare('SELECT operation_key FROM draft_operations').all().length
    steps.push({ step, path, answer, revision, operations })
    if (answer !== expected) problems.push(`${step}: expected ${expected}, got ${answer}`)
    if (revision !== stored[0] || operations !== stored[1]) problems.push(`${step}: expected ${stored.join('/')} stored, got ${revision}/${operations}`)
  }

  try {
    await submit('the canary saves op-42', first, 'saved as revision 1', [1, 1])

    // The off switch, and then a restart on the same file.
    flags = { [FLAG]: { state: 'off' } }
    db.close()
    db = open()
    await submit('op-42 is sent again after the rollback', first, 'saved as revision 1', [1, 1])
    await submit('op-42 is sent with other content', { ...first, body: 'two' }, 'operation_conflict', [1, 1])
    allowed = false
    await submit('op-42 is sent again without permission', first, 'denied', [1, 1])
    allowed = true
    await submit('op-43 continues from what the canary saved', { ...first, expectedRevision: 1, operationKey: 'op-43', body: 'three' }, 'saved as revision 2', [2, 2])
    if (steps.slice(1).some(({ path }) => path !== 'current')) problems.push('a request reached the candidate after it was turned off')
    return { schema: 'rollback-rehearsal/v1', candidate, steps, problems }
  } finally {
    db.close()
    rmSync(folder, { recursive: true })
  }
}
