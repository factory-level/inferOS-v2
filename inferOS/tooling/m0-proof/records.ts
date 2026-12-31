import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { publishable } from './workspace.ts'

const record = z.strictObject({
  at: z.iso.datetime(),
  /** The case, followed by `:claude` or `:codex` when a live client took part. */
  key: z.string(),
  issue: z.string(),
  client: z.string(),
  commit: z.string(),
  command: z.string(),
  expected: z.string(),
  observed: z.string(),
  /** What the corrected version did, for a case that must be caught. */
  corrected: z.string().optional(),
  seconds: z.number(),
  attempts: z.number(),
  intervention: z.string(),
  evidence: z.string().optional(),
  /** `unverified` means that the run gave no verdict. */
  result: z.enum(['passed', 'failed', 'unverified']),
})

export type RunRecord = z.infer<typeof record>

const FILE = join(import.meta.dirname, 'records', 'records.jsonl')

/** Adds one run. Earlier runs of the same case are kept. */
export function saveRecord(run: Omit<RunRecord, 'at'>, path = FILE): void {
  const fields = Object.entries(run).map(([name, value]) => [name, typeof value === 'string' ? publishable(value) : value])
  const checked = record.parse({ ...Object.fromEntries(fields), at: new Date().toISOString() })
  appendFileSync(path, `${JSON.stringify(checked)}\n`)
}

export function readRecords(path = FILE): RunRecord[] {
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => record.parse(JSON.parse(line)))
}
