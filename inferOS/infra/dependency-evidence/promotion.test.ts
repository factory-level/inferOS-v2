import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createCatalogRepository, createScenario, entryFor, GEO_USE, type CatalogRepository } from './fixtures.ts'
import { createSimulatedPromotions } from './promotion.ts'

// The first catalog question starts the real command, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

let repository: CatalogRepository
let base: string
beforeAll(() => {
  repository = createCatalogRepository()
  base = repository.merge(entryFor(GEO_USE))
})
afterAll(() => repository.remove())

it('writes once for op-42, however often it is repeated', () => {
  const promotions = createSimulatedPromotions()
  const { candidate, trusted } = createScenario(repository, base)
  expect(promotions.promote(candidate, trusted).result).toBe('promoted')
  expect(promotions.promote(candidate, trusted).result).toBe('already-promoted')
  expect(promotions.written).toMatchObject([{ operationId: 'op-42', name: 'draft-D-17' }])
})

it('reports a conflict for changed content under the same operation, even if it is approved', () => {
  const promotions = createSimulatedPromotions()
  const first = createScenario(repository, base)
  const changed = createScenario(repository, base, { content: 'draft D-17, edited\n' })
  promotions.promote(first.candidate, first.trusted)
  const [before] = promotions.written
  expect(promotions.promote(changed.candidate, changed.trusted).result).toBe('conflict')
  expect(promotions.written).toEqual([before])
})

it('denies a repeat after the decision is revoked', () => {
  const promotions = createSimulatedPromotions()
  const { candidate, trusted } = createScenario(repository, base)
  promotions.promote(candidate, trusted)
  const repeat = promotions.promote(candidate, { ...trusted, revokedDecisions: ['decision-1'] })
  expect(repeat).toMatchObject({ result: 'denied', check: { findings: [{ rule: 'decision-revoked' }] } })
  expect(promotions.written).toHaveLength(1)
})

it('writes nothing without evidence, then resumes the same operation once it is there', () => {
  const promotions = createSimulatedPromotions()
  const { candidate, trusted } = createScenario(repository, base)
  const { provenance: _absent, ...incomplete } = candidate
  expect(promotions.promote(incomplete, trusted).result).toBe('unavailable')
  expect(promotions.written).toEqual([])
  expect(promotions.promote(candidate, trusted).result).toBe('promoted')
  expect(promotions.written).toHaveLength(1)
})

it('cannot use one decision for a second operation', () => {
  const promotions = createSimulatedPromotions()
  const { candidate, trusted } = createScenario(repository, base)
  promotions.promote(candidate, trusted)
  expect(promotions.promote({ ...candidate, operationId: 'op-43' }, trusted).result).toBe('blocked')
  expect(promotions.written).toHaveLength(1)
})
