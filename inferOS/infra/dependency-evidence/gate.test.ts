import { generateKeyPairSync } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AFTER, BEFORE, GEO, integrity, MATH, VENDORED } from '../../libs/dependency-evidence/fixtures.ts'
import {
  BUILDER, builderKeys, bundledUse, createCatalogRepository, createScenario, entryFor, GEO_USE, signProvenance, site,
  type CatalogRepository, type ScenarioOptions,
} from './fixtures.ts'
import { checkCandidate, sha256, type Candidate, type Trusted } from './gate.ts'

// Each new catalog question starts the real command, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

let repository: CatalogRepository
/** A trusted main on which the distance helper is approved for repository code. */
let base: string
beforeAll(() => {
  repository = createCatalogRepository()
  base = repository.merge(entryFor(GEO_USE))
})
afterAll(() => repository.remove())

function check(options: ScenarioOptions = {}, candidate: Partial<Candidate> = {}, trusted: Partial<Trusted> = {}) {
  const scenario = createScenario(repository, base, options)
  return checkCandidate({ ...scenario.candidate, ...candidate }, { ...scenario.trusted, ...trusted })
}
const rules = ({ findings }: ReturnType<typeof check>) => findings.map(({ rule }) => rule)
const without = (name: 'sbom' | 'provenance' | 'decision' | 'advisories', options: ScenarioOptions = {}): ReturnType<typeof check> => {
  const scenario = createScenario(repository, base, options)
  const { [name]: _left, ...rest } = scenario.candidate
  return checkCandidate(rest, scenario.trusted)
}
const signedFor = (change: Partial<Parameters<typeof signProvenance>[0]>, signer?: Parameters<typeof signProvenance>[1]) => {
  const { candidate } = createScenario(repository, base)
  return signProvenance({
    artifactSha256: sha256(candidate.artifact), revision: candidate.revision, lockfileSha256: sha256(candidate.lockfile),
    sbomSha256: sha256(candidate.sbom ?? ''), ...change,
  }, signer)
}

it('allows a reviewed change when every piece of evidence agrees', () => {
  const result = check()
  expect(result).toMatchObject({ result: 'allowed', findings: [], catalogRevision: base })
  expect(result.changes.map(({ subject }) => subject)).toEqual([GEO, MATH, 'app: @example/geo-distance'])
  // Inherited risk is shown and does not block.
  expect(result.inherited).toHaveLength(1)
})

describe('the bill of materials', () => {
  it('has to be there', () => {
    expect(without('sbom')).toMatchObject({ result: 'unavailable', findings: [{ rule: 'sbom-absent' }] })
  })

  it('has to name every package', () => {
    const { candidate } = createScenario(repository, base)
    const sbom = (candidate.sbom ?? '').replaceAll('example/math', 'example/hidden')
    const result = check({}, { sbom, provenance: signedFor({ sbomSha256: sha256(sbom) }) })
    expect(result.result).toBe('blocked')
    expect(rules(result)).toContain('sbom-missing')
  })

  it('has to be readable', () => {
    expect(rules(check({}, { sbom: '{', provenance: signedFor({ sbomSha256: sha256('{') }) }))).toEqual(['sbom-invalid'])
  })
})

describe('provenance', () => {
  it('has to be there', () => {
    expect(without('provenance')).toMatchObject({ result: 'unavailable', findings: [{ rule: 'provenance-absent' }] })
  })

  it.each<[string, () => unknown, string]>([
    ['another artifact', () => signedFor({ artifactSha256: 'b'.repeat(64) }), 'provenance-artifact'],
    ['a second artifact beside ours', () => signedFor({}, { alsoFor: ['b'.repeat(64)] }), 'provenance-artifact'],
    ['another commit', () => signedFor({ revision: '9'.repeat(40) }), 'provenance-source'],
    ['another lockfile', () => signedFor({ lockfileSha256: 'b'.repeat(64) }), 'provenance-input'],
    ['another bill of materials', () => signedFor({ sbomSha256: 'b'.repeat(64) }), 'provenance-sbom'],
    ['another builder', () => signedFor({}, { builder: `${BUILDER}/fork` }), 'provenance-builder'],
    ['an unknown key', () => signedFor({}, { key: generateKeyPairSync('ed25519').privateKey }), 'provenance-signature'],
    ['no signature', () => ({ ...signedFor({}), signatures: [] }), 'provenance-signature'],
    ['a signature over other text', () => ({ ...signedFor({}), payload: signedFor({ revision: '9'.repeat(40) }).payload }), 'provenance-signature'],
    ['something else entirely', () => ({ builder: BUILDER }), 'provenance-invalid'],
  ])('is refused for %s', (_name, provenance, rule) => {
    expect(check({}, { provenance: provenance() })).toMatchObject({ result: 'blocked', findings: [{ rule }] })
  })

  it('notices an artifact that was replaced after the build', () => {
    const found = rules(check({}, { artifact: Buffer.from('draft D-17, replaced\n') }))
    expect(found).toEqual(expect.arrayContaining(['sbom-artifact', 'provenance-artifact', 'decision-scope']))
  })
})

describe('the human decision', () => {
  it('is required for a dependency change', () => {
    expect(without('decision')).toMatchObject({ result: 'blocked', findings: [{ rule: 'decision-required' }] })
  })

  it('computes the delta from the reviewed baseline even when the candidate reports no changes', () => {
    const { candidate, trusted } = createScenario(repository, base)
    const { decision: _absent, ...request } = candidate
    const wrongBaseline = { ...request, before: trusted.build.side, after: trusted.build.side }
    expect(checkCandidate(wrongBaseline, trusted)).toMatchObject({
      result: 'blocked', findings: [{ rule: 'decision-required' }],
    })
  })

  it('is not asked for when no dependency changed', () => {
    expect(without('decision', { lockfile: BEFORE })).toMatchObject({ result: 'allowed', changes: [] })
  })

  it.each<[string, ScenarioOptions['decision'], string]>([
    ['another operation', { operationId: 'op-43' }, 'decision-scope'],
    ['another base', { base: '9'.repeat(40) }, 'decision-scope'],
    ['another head', { head: '9'.repeat(40) }, 'decision-scope'],
    ['another artifact', { artifactSha256: 'b'.repeat(64) }, 'decision-scope'],
    ['other changes', { changesSha256: 'b'.repeat(64) }, 'decision-scope'],
    ['a different use', { scopeSha256: 'b'.repeat(64) }, 'decision-scope'],
    ['someone who may not decide', { reviewer: 'example-agent' }, 'decision-reviewer'],
    ['a rejection', { verdict: 'reject' }, 'decision-refused'],
    ['requested changes', { verdict: 'request-changes' }, 'decision-refused'],
    ['a decision that has expired', { expiresAt: '2030-01-02T00:00:00Z' }, 'decision-expired'],
    ['a decision from the future', { decidedAt: '2030-01-03T00:00:00Z' }, 'decision-expired'],
  ])('is refused for %s', (_name, decision = {}, rule) => {
    expect(check({ decision })).toMatchObject({ result: 'blocked', findings: [{ rule }] })
  })

  it('stops counting once it is revoked', () => {
    expect(rules(check({}, {}, { revokedDecisions: ['decision-1'] }))).toEqual(['decision-revoked'])
  })

  it('is refused when it has an extra field', () => {
    const { candidate } = createScenario(repository, base)
    expect(rules(check({}, { decision: { ...candidate.decision, approvedByAgent: true } }))).toEqual(['decision-invalid'])
  })
})

describe('risk that came with the change', () => {
  it('blocks a new advisory even with a decision', () => {
    expect(rules(check({}, { advisories: { added: [`${GEO} has a high advisory`], inherited: [] } }))).toEqual(['advisory-new'])
  })

  it('gives no verdict without an advisory check', () => {
    expect(without('advisories')).toMatchObject({ result: 'unavailable', findings: [{ rule: 'advisories-absent' }] })
  })

  it('blocks a package from outside the registry even with a decision', () => {
    const lockfile = AFTER.replace(`{integrity: ${integrity('M')}}`, `{integrity: ${integrity('M')}, tarball: https://example.invalid/math.tgz}`)
    expect(rules(check({ lockfile, uses: [site(GEO_USE)] }))).toEqual(['source-foreign'])
  })

  it.each(['baseline', 'build'] as const)('gives no verdict while %s metadata is missing, including dev tools', (which) => {
    const { candidate, trusted } = createScenario(repository, base)
    const original = trusted[which]
    const facts = new Map(original.side.facts)
    facts.delete('@example/tool@3.0.0')
    const incomplete = { ...original, side: { ...original.side, facts } }
    expect(checkCandidate(candidate, { ...trusted, [which]: incomplete })).toMatchObject({
      result: 'unavailable', resumeAt: 'dependencies', findings: [{ rule: 'metadata-unknown', subject: '@example/tool@3.0.0' }],
    })
    expect(checkCandidate(candidate, trusted).result).toBe('allowed')
  })

  it('gives no verdict when the base is not the trusted one', () => {
    expect(rules(check({}, { base: '9'.repeat(40) }))).toContain('base-stale')
  })

  it('reports a missing transitive license as incomplete even if the signed SBOM contains it', () => {
    const { candidate, trusted } = createScenario(repository, base)
    const { build } = trusted
    const facts = new Map(build.side.facts)
    facts.delete(MATH)
    const incomplete = { ...build, side: { ...build.side, facts } }
    expect(checkCandidate(candidate, { ...trusted, build: incomplete })).toMatchObject({
      result: 'unavailable', findings: [{ rule: 'metadata-unknown', subject: MATH }],
    })
  })

  it('compares the claimed commit, workspace and uses with the separately inspected build', () => {
    expect(rules(check({}, { revision: '9'.repeat(40) }))).toContain('source-revision')
    expect(rules(check({}, { workspace: 'shared' }))).toContain('library-scope')
    expect(rules(check({}, { uses: [site({ ...GEO_USE, target: 'apps' })] }))).toContain('library-scope')
  })

  it('refuses a lockfile text that is not the one that was compared', () => {
    expect(rules(check({}, { lockfile: BEFORE }))).toContain('lockfile-mismatch')
  })
})

describe('curated libraries', () => {
  const decide = (entries: object[], options: ScenarioOptions = {}) => {
    const own = createCatalogRepository()
    try {
      const { candidate, trusted } = createScenario(own, own.merge(...entries), options)
      return checkCandidate(candidate, trusted)
    } finally {
      own.remove()
    }
  }

  it('needs no new selection for a library that is already available and in scope', () => {
    const own = createCatalogRepository()
    try {
      const { candidate, trusted } = createScenario(own, own.mergeWithInventory(AFTER, entryFor(GEO_USE)))
      const { decision: _none, ...rest } = candidate
      expect(checkCandidate(rest, trusted)).toMatchObject({ result: 'allowed', changes: [] })
    } finally {
      own.remove()
    }
  })

  it('needs a request for a new direct dependency', () => {
    expect(check({ uses: [] }).findings).toMatchObject([{ rule: 'library-undeclared', subject: `app (production): ${GEO}` }])
  })

  it('requires a new request when a dev tool starts shipping or another workspace starts using it', () => {
    const moved = BEFORE.replace('    devDependencies:', '    optionalDependencies:')
    expect(check({ lockfile: moved }).findings).toMatchObject([
      { rule: 'library-undeclared', subject: 'app (production): @example/tool@3.0.0' },
    ])
    const shared = AFTER.replace("      '@example/text':\n        specifier:", "      '@example/geo-distance':\n        version: 1.0.0\n      '@example/text':\n        specifier:")
    expect(check({ lockfile: shared, uses: [site(GEO_USE)] }).findings).toMatchObject([
      { rule: 'library-undeclared', subject: `shared (production): ${GEO}` },
    ])
    expect(check({ lockfile: shared, uses: [site(GEO_USE), site(GEO_USE, 'shared')] }).result).toBe('allowed')
  })

  it('does not count a package in another workspace or mode as a shipped selection', () => {
    expect(rules(check({ uses: [site(GEO_USE, 'shared')] }))).toEqual(['library-undeclared', 'library-scope'])
    expect(rules(check({ uses: [site(GEO_USE, 'app', true)] }))).toEqual(['library-undeclared', 'library-scope'])
    const unrelated = AFTER.replace('  shared:\n', "  other:\n    dependencies:\n      '@example/geo-distance':\n        version: 1.0.0\n  shared:\n")
    expect(rules(check({ lockfile: unrelated, uses: [site(GEO_USE), site(GEO_USE, 'other')] }))).toEqual(['library-scope'])
  })

  it('requires the catalog license to agree with the resolved package and vendored copy', () => {
    const use = { ...GEO_USE, license: 'ISC' }
    expect(rules(decide([entryFor(use)], { uses: [site(use)] }))).toEqual(['library-license'])
    const bundle = bundledUse(VENDORED)
    expect(rules(decide([entryFor(bundle)], {
      lockfile: BEFORE, vendored: [{ ...VENDORED, license: 'ISC' }], uses: [site(bundle)],
    }))).toEqual(['library-license'])
  })

  it('cannot be approved by an entry that only the candidate has', () => {
    expect(rules(decide([]))).toEqual(['library-review'])
  })

  it.each<[string, object[], string]>([
    ['revoked', [entryFor(GEO_USE, { status: 'revoked' })], 'library-blocked'],
    ['deprecated', [entryFor(GEO_USE, { status: 'deprecated' })], 'library-blocked'],
    ['past its review date', [entryFor(GEO_USE, { reviewBy: '2020-01-01' })], 'library-review'],
    ['approved with other bytes', [entryFor({ ...GEO_USE, integrity: integrity('B') })], 'library-blocked'],
  ])('is stopped when %s', (_name, entries, rule) => {
    expect(decide(entries)).toMatchObject({ result: 'blocked', findings: [{ rule }] })
  })

  it('compares the request with what was really resolved', () => {
    const use = { ...GEO_USE, integrity: integrity('B') }
    expect(rules(decide([entryFor(use)], { uses: [site(use)] }))).toEqual(['library-integrity'])
  })

  it('never lets an offline helper gain location, network or runtime import support', () => {
    for (const change of [
      { capabilities: ['read-location'] }, { capabilities: ['network'] }, { target: 'gadget-server', bundleSha256: 'a'.repeat(64) },
    ]) {
      expect(rules(check({ uses: [site(GEO_USE), site({ ...GEO_USE, ...change })] }))).toContain('library-review')
    }
  })

  it('covers vendored code although the lockfile is unchanged, separately for each place it runs', () => {
    const client = VENDORED
    const server = { ...VENDORED, path: 'app/vendor/server.js', target: 'gadget-server' }
    const own = createCatalogRepository()
    const main = own.merge(entryFor(bundledUse(client)))
    const vendoredOnly = (vendored: typeof client[], uses: unknown[]) => {
      const scenario = createScenario(own, main, { lockfile: BEFORE, vendored, uses: uses.map((request) => site(request)) })
      return checkCandidate(scenario.candidate, scenario.trusted)
    }

    expect(vendoredOnly([client], [bundledUse(client)])).toMatchObject({ result: 'allowed', changes: [{ kind: 'vendored' }] })
    expect(rules(vendoredOnly([client], []))).toEqual(['library-undeclared'])
    expect(rules(vendoredOnly([client, server], [bundledUse(client)]))).toEqual(['library-undeclared'])
    expect(rules(vendoredOnly([client, server], [bundledUse(client), bundledUse(server)]))).toEqual(['library-review'])
    own.remove()
  })

  it('gives no verdict when the catalog cannot be read or is not the trusted one', () => {
    const unreadable = check({}, {}, { lookUp: () => ({ result: 'unavailable' }) })
    expect(unreadable).toMatchObject({ result: 'unavailable', findings: [{ rule: 'catalog-unavailable' }] })
    const old = check({}, {}, { lookUp: () => ({ result: 'match', base: '9'.repeat(40) }) })
    expect(old).toMatchObject({ result: 'unavailable', findings: [{ rule: 'catalog-stale' }] })
  })

  it('refuses a request that the catalog command cannot read', () => {
    expect(rules(check({ uses: [site(GEO_USE), site({ ...GEO_USE, approved: true })] }))).toEqual(['library-invalid'])
  })
})

it('lets a violation win over missing evidence, and names where to resume', () => {
  const { candidate, trusted } = createScenario(repository, base)
  const { sbom: _sbom, decision: _decision, ...rest } = candidate
  const result = checkCandidate(rest, trusted)
  expect(result.result).toBe('blocked')
  expect(rules(result)).toEqual(expect.arrayContaining(['sbom-absent', 'decision-required']))
  expect(result.resumeAt).toBe('build')
  expect(check().resumeAt).toBe('promote')
  expect(without('decision').resumeAt).toBe('decision')
})

it('keeps the signing key out of everything it returns', () => {
  const secret = builderKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().split('\n')[1] ?? ''
  expect(secret).not.toBe('')
  expect(JSON.stringify([check(), createScenario(repository, base).candidate])).not.toContain(secret)
})
