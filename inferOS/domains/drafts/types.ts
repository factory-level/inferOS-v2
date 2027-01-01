import { z } from 'zod'
import type { OperationTrace } from '../../libs/decision-trace/index.ts'

/** Half of a surrogate pair has no UTF-8 form, so a database would store another character instead. */
const text = z.string().refine((value) => value.isWellFormed(), 'Contains half a character')
const key = text.min(1).max(128)

/** What a save accepts. Checked at run time too, because callers may hold untrusted data. */
export const saveDraftInput = z.strictObject({
  draftId: key,
  /** The revision the edit was based on. 0 creates the draft. */
  expectedRevision: z.int().min(0),
  /** Identifies this save. Send the same key again to retry it safely. */
  operationKey: key,
  title: text.max(200).regex(/\S/, 'Title cannot be blank'),
  body: text.max(100_000),
})

export type SaveDraftInput = z.infer<typeof saveDraftInput>

/** A saved draft. Also checks records read back from storage. */
export const draft = z.strictObject({
  draftId: key,
  revision: z.int().min(1),
  title: z.string(),
  body: z.string(),
})

export type Draft = z.infer<typeof draft>

export type SaveDraftError =
  /** Nothing was saved. Fix the listed fields; retrying unchanged cannot work. */
  | { code: 'invalid_payload'; issues: { path: string; message: string }[] }
  /** Someone saved first. Reload, reapply the edit and save with a new key. 0 means no such draft. */
  | { code: 'stale_revision'; currentRevision: number }
  /** This key already saved something different. Use a new key. */
  | { code: 'operation_conflict' }
  /** The caller may not save this draft. Nothing was saved, and no earlier result is revealed. */
  | { code: 'denied' }

export type SaveDraftResult =
  | { ok: true; revision: number }
  | { ok: false; error: SaveDraftError }

export interface DraftsOptions {
  /** Whether the caller may save this draft. Asked on every save. */
  maySave: (draftId: string) => boolean
}

/** A `maySave` for when every caller may save every draft. */
export const allowAll = () => true

export interface Drafts {
  /**
   * Saves a draft completely or not at all. Expected refusals are returned. A storage failure
   * throws, and is safe to retry with the same input. `trace` records what was decided, and never
   * changes it.
   */
  saveDraft(input: SaveDraftInput, trace?: OperationTrace): Promise<SaveDraftResult>
  /** The latest saved draft, or undefined if there is none. */
  loadDraft(draftId: string, trace?: OperationTrace): Promise<Draft | undefined>
}

/** Drafts whose rules are checked on every call, traced or not. See docs/decision-trace.md. */
export interface GuardedDrafts extends Drafts {
  /** Calls made without a trace. They leave no record of what was decided. */
  untracedCalls(): number
  /** Times a trace or a statement count threw. Above 0, some traces are missing or incomplete. */
  traceFailures(): number
}
