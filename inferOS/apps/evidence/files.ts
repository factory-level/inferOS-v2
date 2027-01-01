/** Where the evidence is kept. All of it is checked on the way in. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { branchSettings, identity, run, type BranchSettings, type Identity, type Run } from '../../libs/evidence/index.ts'

const FOLDER = join(import.meta.dirname, '../../docs/release-proof')

export const FILES = {
  candidate: join(FOLDER, 'candidate.json'),
  runs: join(FOLDER, 'runs.jsonl'),
  settings: join(FOLDER, 'main-settings.json'),
  matrix: join(FOLDER, 'matrix.md'),
} as const

const candidateFile = z.strictObject({ base: run.shape.base, ...identity.shape })

const parse = (text: string): unknown => JSON.parse(text)

export function readEvidence(): { base: string; candidate: Identity; runs: Run[]; settings: BranchSettings } {
  const { base, ...candidate } = candidateFile.parse(parse(readFileSync(FILES.candidate, 'utf8')))
  const lines = readFileSync(FILES.runs, 'utf8').split('\n').filter(Boolean)
  return {
    base, candidate,
    runs: lines.map((line) => run.parse(parse(line))),
    settings: branchSettings.parse(parse(readFileSync(FILES.settings, 'utf8'))),
  }
}
