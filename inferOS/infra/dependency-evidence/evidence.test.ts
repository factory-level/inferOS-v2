import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { toEvidence } from './evidence.ts'
import { createCatalogRepository, createScenario, entryFor, GEO_USE, site, type CatalogRepository } from './fixtures.ts'
import { checkCandidate } from './gate.ts'

// The first catalog question starts the real command, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

let repository: CatalogRepository
let base: string
beforeAll(() => {
  repository = createCatalogRepository()
  base = repository.merge(entryFor(GEO_USE))
})
afterAll(() => repository.remove())

const run = { owner: 'example-team', trigger: 'pull-request', command: 'synthetic walkthrough', elapsedMs: 12.6 }

it('records what was decided, about what, and where to resume', () => {
  const { candidate, trusted } = createScenario(repository, base)
  const check = checkCandidate(candidate, trusted)
  expect(toEvidence(candidate, check, run)).toEqual({
    issue: 'FAC-556', operationId: 'op-42', base, revision: candidate.revision, catalogRevision: base,
    artifactSha256: check.artifactSha256, changesSha256: check.changesSha256,
    scopeSha256: check.scopeSha256, changes: { added: 2, usage: 1 },
    scope: ['app (production): @example/geo-distance@1.0.0 . in infra on worker for distance-between-points'],
    result: 'allowed', rules: [], decision: { id: 'decision-1', verdict: 'approve-once' }, resumeAt: 'promote',
    owner: 'example-team', trigger: 'pull-request', command: 'synthetic walkthrough', elapsedMs: 13,
  })
})

it('leaves out who decided, why, and text that came from outside', () => {
  const { candidate, trusted } = createScenario(repository, base)
  const changed = { ...candidate, advisories: { added: ['text from a registry'], inherited: [] } }
  const text = JSON.stringify(toEvidence(changed, checkCandidate(changed, trusted), run))
  expect(text).toContain('advisory-new')
  for (const secret of ['example-maintainer', 'handwritten distance formula', 'text from a registry']) expect(text).not.toContain(secret)
})

it('says that there was no readable decision', () => {
  const { candidate, trusted } = createScenario(repository, base)
  const changed = { ...candidate, decision: { id: 'decision-1' }, uses: [site('not a request')] }
  expect(toEvidence(changed, checkCandidate(changed, trusted), run)).toMatchObject({ decision: null, scope: ['unreadable request'] })
})
