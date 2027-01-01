import { describe, expect, it } from 'vitest'
import { AFTER, FACTS, GEO, integrity, MATH, TEXT, VENDORED } from './fixtures.ts'
import { parseLockfile, productionTree } from './lockfile.ts'
import { createSbom, reconcileSbom, type BuildSubject } from './sbom.ts'

const build: BuildSubject = {
  name: 'draft-D-17', artifactSha256: 'a'.repeat(64), revision: '1'.repeat(40), lockfileSha256: 'd'.repeat(64),
  tree: productionTree(parseLockfile(AFTER), 'app'), facts: FACTS, vendored: [VENDORED], exclusions: [],
}
const rules = (sbom: unknown, subject = build) => reconcileSbom(sbom, subject).map(({ rule, subject: about }) => `${rule} ${about}`)

describe('a software bill of materials', () => {
  it('is CycloneDX and links the artifact, revision and build input', () => {
    const sbom = createSbom(build)
    expect(sbom).toMatchObject({
      bomFormat: 'CycloneDX', specVersion: '1.6',
      metadata: { component: { version: build.revision, hashes: [{ alg: 'SHA-256', content: build.artifactSha256 }] } },
    })
    expect(JSON.stringify(sbom)).toContain(build.lockfileSha256)
    expect(sbom.components.map(({ 'bom-ref': ref }) => ref)).toEqual([
      'pkg:npm/%40example/geo-distance@1.0.0', 'pkg:npm/%40example/math@2.0.0', 'pkg:npm/%40example/text@1.0.0',
      `vendored:${VENDORED.target}:${VENDORED.path}`,
    ])
  })

  it('agrees with the build it was made from, also after a trip through a file', () => {
    expect(rules(JSON.parse(JSON.stringify(createSbom(build))))).toEqual([])
  })

  it.each([GEO, MATH, TEXT])('is refused when %s is missing', (id) => {
    const tree = new Map([...build.tree].filter(([key]) => key !== id))
    expect(rules(createSbom({ ...build, tree }))).toContain(`sbom-missing ${id}`)
  })

  it('is refused when vendored code is missing', () => {
    expect(rules(createSbom({ ...build, vendored: [] }))).toEqual([`sbom-missing ${VENDORED.path}`])
  })

  it('distinguishes the same file shipped to two targets', () => {
    const both = { ...build, vendored: [VENDORED, { ...VENDORED, target: 'gadget-server' }] }
    expect(rules(createSbom(both), both)).toEqual([])
    expect(rules(createSbom(build), both)).toEqual([`sbom-missing ${VENDORED.path}`])
  })

  it('is refused when it lists something the build does not contain', () => {
    const sbom = createSbom(build)
    const tree = new Map([...build.tree].filter(([key]) => key !== MATH))
    expect(rules(sbom, { ...build, tree })).toContain(`sbom-extra ${MATH}`)
  })

  it('is refused when it lists one component twice', () => {
    const sbom = createSbom(build)
    expect(rules({ ...sbom, components: [...sbom.components, ...sbom.components.slice(0, 1)] })).toEqual([`sbom-duplicate ${GEO}`])
  })

  it.each([
    ['other package bytes', { tree: new Map([...build.tree, [TEXT, { integrity: integrity('B'), source: 'registry', dependsOn: [] }]]) }, `sbom-mismatch ${TEXT}`],
    ['another license', { facts: new Map([...FACTS, [TEXT, { license: 'ISC', installScript: false }]]) }, `sbom-mismatch ${TEXT}`],
    ['other vendored bytes', { vendored: [{ ...VENDORED, sha256: 'f'.repeat(64) }] }, `sbom-mismatch ${VENDORED.path}`],
    ['another artifact', { artifactSha256: 'b'.repeat(64) }, 'sbom-artifact artifact'],
    ['another artifact name', { name: 'other' }, 'sbom-artifact artifact'],
    ['another revision', { revision: '2'.repeat(40) }, 'sbom-revision revision'],
    ['another lockfile', { lockfileSha256: 'e'.repeat(64) }, 'sbom-input lockfile'],
  ])('is refused for %s', (_name, change, expected) => {
    expect(rules(createSbom(build), { ...build, ...change })).toContain(expected)
  })

  it('is refused when it hides which package needs another', () => {
    const sbom = createSbom(build)
    const dependencies = sbom.dependencies.map((entry) => ({ ...entry, dependsOn: [] }))
    expect(rules({ ...sbom, dependencies })).toEqual([`sbom-mismatch ${GEO}`])
  })

  it('accepts an exclusion only when the reviewed list has the same one', () => {
    const exclusions = [{ id: MATH, reason: 'Replaced by the platform at build time.' }]
    const sbom = createSbom({ ...build, exclusions })
    expect(sbom.components.some(({ name }) => name === '@example/math')).toBe(false)
    expect(rules(sbom, { ...build, exclusions })).toEqual([])
    expect(rules(sbom)).toContain(`sbom-missing ${MATH}`)
    expect(rules(sbom)).toContain('sbom-exclusions exclusions')
  })

  it.each([undefined, {}, { ...createSbom(build), specVersion: '9' }])('is refused when it is not a readable SBOM', (sbom) => {
    expect(rules(sbom)).toEqual(['sbom-invalid sbom'])
  })
})
