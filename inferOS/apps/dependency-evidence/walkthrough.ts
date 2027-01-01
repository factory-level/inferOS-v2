/** Plants each problem in a made-up build of draft D-17, shows that it stops, and continues after the fix. */
import { AFTER, BEFORE, VENDORED } from '../../libs/dependency-evidence/fixtures.ts'
import { toEvidence, type Evidence } from '../../infra/dependency-evidence/evidence.ts'
import { bundledUse, createCatalogRepository, createScenario, entryFor, GEO_USE, signProvenance, site } from '../../infra/dependency-evidence/fixtures.ts'
import { sha256, type Candidate, type Trusted } from '../../infra/dependency-evidence/gate.ts'
import { createSimulatedPromotions, type PromotionResult } from '../../infra/dependency-evidence/promotion.ts'

export interface Row {
  step: string
  expected: PromotionResult['result']
  outcome: PromotionResult['result']
  /** How many promotions were written so far. */
  writes: number
  evidence: Evidence
}

export function runWalkthrough(): Row[] {
  const repository = createCatalogRepository()
  try {
    const promotions = createSimulatedPromotions()
    const rows: Row[] = []
    const run = (step: string, expected: Row['expected'], candidate: Candidate, trusted: Trusted) => {
      const start = performance.now()
      const { result, check } = promotions.promote(candidate, trusted)
      const about = { owner: 'example-team', trigger: 'synthetic', command: 'node inferOS/apps/dependency-evidence/cli.ts walkthrough', elapsedMs: performance.now() - start }
      rows.push({ step, expected, outcome: result, writes: promotions.written.length, evidence: toEvidence(candidate, check, about) })
    }

    const existing = createScenario(repository, repository.mergeWithInventory(AFTER, entryFor(GEO_USE)))
    const { decision: _alreadyReviewed, ...reuse } = existing.candidate
    run('library already available', 'promoted', { ...reuse, operationId: 'op-41' }, existing.trusted)

    const base = repository.merge(entryFor(GEO_USE))
    const { candidate, trusted } = createScenario(repository, base)
    const { decision, ...undecided } = candidate
    const { provenance: _provenance, ...unsigned } = candidate

    run('dependency change without a decision', 'blocked', undecided, trusted)
    run('package missing from the SBOM', 'blocked', withoutMath(candidate), trusted)
    run('no provenance', 'unavailable', unsigned, trusted)
    run('another artifact', 'blocked', { ...candidate, artifact: Buffer.from('draft D-17, replaced\n') }, trusted)
    run('corrected', 'promoted', { ...undecided, decision }, trusted)
    run('repeated', 'already-promoted', candidate, trusted)
    const edited = createScenario(repository, base, { content: 'draft D-17, edited\n' })
    run('changed content, same operation', 'conflict', edited.candidate, edited.trusted)

    const vendored = createScenario(repository, base, {
      lockfile: BEFORE, vendored: [VENDORED], uses: [site(bundledUse(VENDORED))], decision: { id: 'decision-2', operationId: 'op-43' },
    })
    run('vendored in a gadget, lockfile unchanged', 'blocked', { ...vendored.candidate, operationId: 'op-43' }, vendored.trusted)
    const located = createScenario(repository, base, {
      uses: [site(GEO_USE), site({ ...GEO_USE, capabilities: ['read-location'] })], decision: { id: 'decision-3', operationId: 'op-44' },
    })
    run('offline helper asks for location', 'blocked', { ...located.candidate, operationId: 'op-44' }, located.trusted)

    const revokedBase = repository.merge(entryFor(GEO_USE, { status: 'revoked' }))
    run('repeated after revocation', 'denied', candidate, createScenario(repository, revokedBase).trusted)
    const removed = createScenario(repository, revokedBase, { lockfile: BEFORE, content: 'draft D-17, own formula\n' })
    const { decision: _unneeded, ...withoutLibrary } = removed.candidate
    run('library removed', 'promoted', { ...withoutLibrary, operationId: 'op-45' }, removed.trusted)
    return rows
  } finally {
    repository.remove()
  }
}

/** A deliberately unavailable proof is expected. An unrelated missing prerequisite is a failed run. */
export function walkthroughStatus(rows: readonly Row[]): number {
  if (rows.length === 0 || rows.some(({ evidence }) => evidence.rules.includes('catalog-unavailable'))) return 2
  const unexpected = rows.filter(({ expected, outcome }) => expected !== outcome)
  if (unexpected.some(({ outcome }) => outcome === 'unavailable')) return 2
  return unexpected.length > 0 ? 1 : 0
}

/** Leaves a shipped package out of the list and signs that list, as a faulty generator would. */
function withoutMath(candidate: Candidate): Candidate {
  const sbom = (candidate.sbom ?? '').replace(/\{"type":"library","bom-ref":"pkg:npm\/%40example\/math.*?\}\]\},/, '')
  return {
    ...candidate, sbom,
    provenance: signProvenance({
      artifactSha256: sha256(candidate.artifact), revision: candidate.revision, lockfileSha256: sha256(candidate.lockfile), sbomSha256: sha256(sbom),
    }),
  }
}
