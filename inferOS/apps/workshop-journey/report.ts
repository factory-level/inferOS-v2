import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Incomplete } from './outcome.ts'
import type { Result } from './run.ts'

/** A new folder outside the repository for one run's evidence. */
export const newFolder = () => mkdtempSync(join(tmpdir(), 'workshop-journey-'))

/** Evidence is never mixed with older evidence. */
export function requireEmpty(folder: string): void {
  if (existsSync(folder) && readdirSync(folder).length > 0) throw new Incomplete('the evidence folder is not empty')
}

export function saveJson(folder: string, name: string, value: unknown): void {
  writeFileSync(join(folder, name), `${JSON.stringify(value, null, 2)}\n`)
}

/** The result for a terminal. It holds only what `result.json` does. */
export function reportLines({ steps, surface, status, reason, before, after, writes, secondInstance }: Result, out: string): string[] {
  const because = (text: string | undefined) => text === undefined ? '' : `: ${text}`
  return [
    ...steps.map((step) => `${step.outcome.padEnd(10)} ${step.journey}: ${step.step} (${step.elapsedMs} ms)${because(step.reason)}`),
    `${surface} ${status}${because(reason)}`,
    `stored: ${before?.value ?? 'not read'} -> ${after?.value ?? 'not read'}, writes: ${writes ?? 'not counted'}, second instance: ${secondInstance}`,
    `evidence: ${out}`,
  ]
}
