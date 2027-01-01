import { describe, expect, it } from 'vitest'
import { compareDependencies, describeChanges, missingFacts, type Side } from './delta.ts'
import { AFTER, BEFORE, FACTS, GEO, integrity, MATH, TEXT, VENDORED } from './fixtures.ts'
import { parseLockfile } from './lockfile.ts'

const side = (lockfile: string, rest: Partial<Side> = {}): Side => ({
  lock: parseLockfile(lockfile), builds: new Map(), facts: FACTS, vendored: [], ...rest,
})
const kinds = (before: Side, after: Side) => compareDependencies(before, after).map(({ kind, subject }) => `${kind} ${subject}`)

describe('what a change does to dependencies', () => {
  it('finds nothing when nothing changed', () => {
    expect(compareDependencies(side(AFTER), side(AFTER))).toEqual([])
  })

  it('tells a direct addition from the transitive one it brings', () => {
    const changes = compareDependencies(side(BEFORE), side(AFTER))
    expect(changes).toMatchObject([
      { kind: 'added', subject: GEO, direct: true }, { kind: 'added', subject: MATH, direct: false },
      { kind: 'usage', subject: 'app: @example/geo-distance', detail: `not used → ${GEO} for production` },
    ])
    expect(changes[0]?.detail).toMatch(/MIT/)
  })

  it('says so when the license of an added package is unknown', () => {
    const [change] = compareDependencies(side(BEFORE), side(AFTER, { facts: new Map() }))
    expect(change?.detail).toMatch(/license unknown.*install script unknown/)
  })

  it('reports a removal', () => {
    expect(kinds(side(AFTER), side(BEFORE))).toEqual([`removed ${GEO}`, `removed ${MATH}`, 'usage app: @example/geo-distance'])
  })

  it('reports different bytes under an unchanged version', () => {
    const changed = BEFORE.replace(integrity('T'), integrity('B'))
    expect(kinds(side(BEFORE), side(changed))).toEqual([`integrity ${TEXT}`])
  })

  it('reports a package that now comes from somewhere else', () => {
    const changed = BEFORE.replace('resolution: {', 'resolution: {tarball: https://example.invalid/text.tgz, ')
    expect(kinds(side(BEFORE), side(changed))).toEqual([`source ${TEXT}`])
  })

  it('reports a changed license', () => {
    const facts = new Map([...FACTS, [TEXT, { license: 'GPL-3.0-only', installScript: false }] as const])
    expect(kinds(side(BEFORE), side(BEFORE, { facts }))).toEqual([`license ${TEXT}`])
  })

  it('does not call a license changed when the base is simply not installed', () => {
    expect(kinds(side(BEFORE, { facts: new Map() }), side(BEFORE))).toEqual([])
  })

  it('reports a new permission to run an install script', () => {
    const builds = new Map([['@example/text', true]])
    expect(kinds(side(BEFORE), side(BEFORE, { builds }))).toEqual(['install-script @example/text'])
  })

  it('reports an install script that an unchanged version did not have before', () => {
    const facts = new Map([...FACTS, [TEXT, { license: 'MIT', installScript: true }] as const])
    expect(kinds(side(BEFORE), side(BEFORE, { facts }))).toEqual([`install-script ${TEXT}`])
  })

  it('notices edits to an existing lifecycle command, and reports missing metadata separately', () => {
    const withScript = (digest: string) => side(BEFORE, {
      facts: new Map([...FACTS, [TEXT, { license: 'MIT', installScript: true, installScriptSha256: digest }] as const]),
    })
    expect(kinds(withScript('a'.repeat(64)), withScript('b'.repeat(64)))).toEqual([`install-script ${TEXT}`])
    expect(missingFacts(withScript(''))).toEqual([TEXT])
    expect(missingFacts(side(BEFORE, { facts: new Map() }))).toEqual([TEXT, '@example/tool@3.0.0'])
  })

  it('reports vendored code although the lockfile is the same', () => {
    expect(kinds(side(BEFORE), side(BEFORE, { vendored: [VENDORED] }))).toEqual([`vendored ${VENDORED.path}`])
    const edited = { ...VENDORED, sha256: 'e'.repeat(64) }
    expect(kinds(side(BEFORE, { vendored: [VENDORED] }), side(BEFORE, { vendored: [edited] }))).toEqual([`vendored ${VENDORED.path}`])
    expect(kinds(side(BEFORE, { vendored: [VENDORED] }), side(BEFORE))).toEqual([`vendored ${VENDORED.path}`])
  })

  it('reports a dependency that moved from development into what ships', () => {
    const moved = BEFORE.replace("    devDependencies:\n      '@example/tool'", "    optionalDependencies:\n      '@example/tool'")
    expect(kinds(side(BEFORE), side(moved))).toEqual(['usage app: @example/tool'])
    expect(compareDependencies(side(BEFORE), side(moved)).map(({ selection }) => selection)).toEqual([
      { workspace: 'app', development: false, id: '@example/tool@3.0.0' },
    ])
  })
})

it('describes the same changes the same way in any order, and a different set differently', () => {
  const all = compareDependencies(side(BEFORE), side(AFTER))
  expect(describeChanges(all)).toBe(describeChanges(all.toReversed()))
  expect(describeChanges(all)).not.toBe(describeChanges(all.slice(1)))
})
