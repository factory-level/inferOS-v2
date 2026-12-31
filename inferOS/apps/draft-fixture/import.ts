import { z } from 'zod'
import type { Drafts } from '../../domains/drafts/index.ts'

const importFile = z.array(z.object({ id: z.string(), title: z.string(), text: z.string() }))

export interface ImportReport {
  imported: string[]
  skipped: { id: string; reason: string }[]
}

/**
 * Caller 2: a batch import of new drafts. Running the same batch again changes nothing, and it
 * never overwrites a draft that already exists.
 */
export async function importDrafts(drafts: Drafts, batchId: string, json: string): Promise<ImportReport> {
  const report: ImportReport = { imported: [], skipped: [] }
  for (const { id, title, text } of importFile.parse(JSON.parse(json))) {
    const result = await drafts.saveDraft({
      draftId: id,
      expectedRevision: 0,
      operationKey: `${batchId}:${id}`,
      title,
      body: text,
    })
    if (result.ok) report.imported.push(id)
    else report.skipped.push({ id, reason: result.error.code })
  }
  return report
}
