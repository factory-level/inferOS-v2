/**
 * For storage adapters in infra/ only. Callers use index.ts.
 */
import type { Draft, SaveDraftInput } from './types.ts'

export { createDrafts } from './save.ts'
export { draft, saveDraftInput } from './types.ts'
export type { Draft, Drafts, DraftsOptions, SaveDraftInput } from './types.ts'

/** A completed save, kept so that a retry returns the first result. */
export interface SavedOperation {
  request: SaveDraftInput
  revision: number
}

export interface DraftTransaction {
  findDraft(draftId: string): Draft | undefined
  findOperation(operationKey: string): SavedOperation | undefined
  putDraft(draft: Draft): void
  recordOperation(operation: SavedOperation): void
}

export interface DraftStore {
  /**
   * Runs `work` with no other transaction in between. Keeps all of its writes, or none if it
   * throws. `work` is synchronous so that nothing can interleave with it.
   */
  transact<T>(work: (tx: DraftTransaction) => T): T
}
