/** The two ways to send a save, and candidates that are broken on purpose. */
import type { DatabaseSync } from 'node:sqlite'
import type { DraftsOptions, SaveDraftInput, SaveDraftResult } from '../../domains/drafts/index.ts'
import { createSqliteDrafts } from '../../infra/drafts/sqlite.ts'
import type { OperationTrace } from '../../libs/decision-trace/index.ts'
import type { Path } from '../../libs/rollout/index.ts'

export const SCENARIOS = ['healthy', 'invariant-breach', 'error-regression', 'latency-regression', 'missing-telemetry'] as const
export type Scenario = (typeof SCENARIOS)[number]
/** `trims-text` looks healthy until the rollback. */
export type Candidate = Scenario | 'trims-text'

export interface PathOptions extends DraftsOptions {
  candidate?: Candidate
  /** Lets virtual time pass. */
  wait?: (ms: number) => void
}

/** Saves and shows the result. Throws when the save did. */
export type Submit = (input: SaveDraftInput, trace: OperationTrace) => Promise<SaveDraftResult>

const show = (result: SaveDraftResult, trace: OperationTrace): SaveDraftResult => {
  if (result.ok) trace.visible('succeeded', 'ok')
  else trace.visible('refused', result.error.code)
  return result
}

/** The flag decides only this. Both paths save through the same service, with the same permission. */
export function openPath(
  path: Path, db: DatabaseSync, { maySave, candidate = 'healthy', wait = () => {} }: PathOptions,
): Submit {
  let asked = 0
  const drafts = createSqliteDrafts(db, {
    maySave(draftId) {
      wait(4)
      asked += 1
      if (path === 'candidate' && candidate === 'error-regression' && asked % 5 === 0) throw new Error('synthetic failure')
      return maySave(draftId)
    },
  })
  const send: Submit = (input, trace) => drafts.saveDraft(input, trace).catch((error: unknown) => {
    trace.visible('unknown', 'no_response')
    throw error
  })
  if (path === 'current') return async (input, trace) => show(await send(input, trace), trace)
  return async (input, trace) => {
    // What is new: it reads the draft ahead, to have it ready for the person.
    await drafts.loadDraft(input.draftId)
    wait(candidate === 'latency-regression' ? 10 : 1)
    const result = await send(candidate === 'trims-text' ? { ...input, body: input.body.trim() } : input, trace)
    // Broken on purpose: it says "saved" whatever the answer was.
    if (candidate === 'invariant-breach') trace.visible('succeeded', 'ok')
    else show(result, trace)
    return result
  }
}
