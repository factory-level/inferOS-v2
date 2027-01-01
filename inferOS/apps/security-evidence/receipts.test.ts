import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { toEvidence } from '../../infra/dependency-evidence/evidence.ts'
import { createCatalogRepository, createScenario, entryFor, GEO_USE } from '../../infra/dependency-evidence/fixtures.ts'
import { checkCandidate, sha256 } from '../../infra/dependency-evidence/gate.ts'
import { judge, writeScan, type ScanOptions } from '../../infra/static-analysis/fixtures.ts'
import type { Trigger } from '../../libs/static-analysis/report.ts'
import { claimPass } from './walkthrough.ts'
import { openReceipt, sealDependencies, sealStaticAnalysis, type Sealed } from './receipts.ts'

// The first catalog question starts the real command, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

const ARTIFACT = 'a'.repeat(64)
const reportedAt = new Date('2026-12-30T10:02:00Z')

function staticReceipt(options: ScanOptions = {}, trigger: Trigger = 'push'): Sealed {
  const scan = writeScan(options)
  try {
    return sealStaticAnalysis(judge(scan, { trigger }), ARTIFACT, reportedAt)
  } finally {
    scan.remove()
  }
}

let dependencies: (trigger: string, change?: object) => Sealed
let remove: () => void
beforeAll(() => {
  const repository = createCatalogRepository()
  remove = repository.remove
  const { candidate, trusted } = createScenario(repository, repository.merge(entryFor(GEO_USE)))
  dependencies = (trigger, change = {}) => {
    const changed = { ...candidate, ...change }
    const about = { owner: 'supply chain', trigger, command: 'made up', elapsedMs: 30_000 }
    return sealDependencies(toEvidence(changed, checkCandidate(changed, trusted), about), new Date('2026-12-30T10:00:00Z'), reportedAt)
  }
})
afterAll(() => remove())

it('turns a static analysis record into a run that names its own receipt', () => {
  const sealed = staticReceipt()
  expect(openReceipt(sealed)).toMatchObject({
    suite: 'FAC-555', revision: '1'.repeat(40), artifact: ARTIFACT, owner: 'source review', trigger: 'merge', disposition: 'passed',
    startedAt: new Date('2026-12-30T10:00:00Z'), elapsedMs: 60_000, reportedAt, evidence: `sha256:${sealed.id}`,
  })
  expect(openReceipt(staticReceipt({ findings: 1 }))?.disposition).toBe('failed')
  expect(openReceipt(staticReceipt({ analysedFiles: 1 }))?.disposition).toBe('incomplete')
})

it('turns a dependency check into a run, with missing evidence as incomplete', () => {
  const sealed = dependencies('push')
  expect(openReceipt(sealed)).toMatchObject({
    suite: 'FAC-556', owner: 'supply chain', trigger: 'merge', disposition: 'passed', evidence: `sha256:${sealed.id}`,
  })
  expect(openReceipt(dependencies('push', { decision: undefined }))?.disposition).toBe('failed')
  expect(openReceipt(dependencies('push', { provenance: undefined }))?.disposition).toBe('incomplete')
})

it.each([['push', 'merge'], ['schedule', 'daily'], ['workflow_dispatch', 'manual'], ['pull_request', 'manual']] as const)(
  'lets a %s run fill only a %s slot', (trigger, slot) => {
    expect(openReceipt(staticReceipt({}, trigger))?.trigger).toBe(slot)
    expect(openReceipt(dependencies(trigger))?.trigger).toBe(slot)
  })

it('says that an exception is no longer needed only when a clean, complete scan says so', () => {
  const ends = { exceptionEnds: '2027-01-15T00:00:00Z' }
  const clean = openReceipt(staticReceipt(ends), 'SA-1')
  expect(clean?.remediates?.finding).toBe('SA-1')
  expect(clean?.remediates?.scope).toMatch(/^static-analysis\/[0-9a-f]{64}$/)
  const stillNeeded = openReceipt(staticReceipt({ ...ends, findings: 1 }), 'SA-1')
  expect(stillNeeded?.disposition).toBe('passed')
  expect(stillNeeded?.remediates).toBeUndefined()
  expect(openReceipt(staticReceipt(ends), 'SA-2')?.remediates).toBeUndefined()
  expect(openReceipt(staticReceipt({ ...ends, analysedFiles: 1 }), 'SA-1')?.remediates).toBeUndefined()
})

it('refuses a receipt that was edited, or that contradicts itself', () => {
  const sealed = staticReceipt({ findings: 1 })
  // The edited text is a consistent pass, so only the ID can give it away.
  const text = claimPass(sealed.text)
  expect(openReceipt({ id: sha256(text), text })?.disposition).toBe('passed')
  expect(openReceipt({ id: sealed.id, text })).toBeUndefined()
  // Even with a new, matching ID: a pass with a blocking finding was not written by these rules.
  const record = judge(writeScanOnce({ findings: 1 }), { trigger: 'push' })
  const passed = { ...record, status: 'passed', exitCode: 0 } as const
  expect(openReceipt(sealStaticAnalysis(passed, ARTIFACT, reportedAt))).toBeUndefined()
  expect(openReceipt(sealStaticAnalysis({ ...passed, counts: null }, ARTIFACT, reportedAt))).toBeUndefined()
  expect(openReceipt({ id: 'x', text: 'not JSON' })).toBeUndefined()
})

it('cannot place a report that has no scan time', () => {
  const scan = writeScanOnce({})
  rmSync(join(scan.root, 'scan/manifest.json'))
  const run = openReceipt(sealStaticAnalysis(judge(scan, { trigger: 'push' }), ARTIFACT, reportedAt))
  expect(run).toMatchObject({ disposition: 'incomplete', startedAt: reportedAt, elapsedMs: 0 })
})

const scans: { remove(): void }[] = []
afterAll(() => scans.forEach((scan) => scan.remove()))
function writeScanOnce(options: ScanOptions) {
  const scan = writeScan(options)
  scans.push(scan)
  return scan
}
