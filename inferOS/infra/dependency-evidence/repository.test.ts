import { expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compareDependencies } from '../../libs/dependency-evidence/delta.ts'
import { productionTree } from '../../libs/dependency-evidence/lockfile.ts'
import { createSbom, reconcileSbom } from '../../libs/dependency-evidence/sbom.ts'
import { compareRevisions, readInstalledFacts, readRevision } from './repository.ts'

const root = fileURLToPath(new URL('../../..', import.meta.url))
const { lockfile, side, revision } = readRevision(root, 'HEAD')
const installed = join(root, 'node_modules/.pnpm')
const facts = readInstalledFacts(installed)

it('reads the real lockfile completely', () => {
  expect(side.lock.packages.size).toBe(lockfile.match(/^ {4}resolution: /gm)?.length)
  expect(revision).toMatch(/^[0-9a-f]{40}$/)
  expect(compareDependencies(side, side)).toEqual([])
})

it('resolves every real workspace and lists each of its packages', () => {
  for (const folder of side.lock.importers.keys()) {
    const tree = productionTree(side.lock, folder)
    const subject = {
      name: folder, tree, revision, artifactSha256: 'a'.repeat(64), lockfileSha256: 'b'.repeat(64), facts: side.facts, vendored: [], exclusions: [],
    }
    const sbom = createSbom(subject)
    expect(sbom.components).toHaveLength(tree.size)
    expect(reconcileSbom(sbom, subject)).toEqual([])
  }
})

it('reads the license of an installed package, and leaves out one that is not installed', () => {
  const [zod] = productionTree(side.lock, 'inferOS').keys()
  expect(facts.get(zod ?? '')).toEqual({ license: 'MIT', installScript: false })
  expect(facts.has('@example/text@1.0.0')).toBe(false)
  expect([...facts].some(([id, { installScript }]) => id.startsWith('esbuild@') && installScript)).toBe(true)
})

it('uses the real installation as revision evidence only when its whole lockfile matches', () => {
  // The verification clone installs only the workspaces needed to run its checks.
  if (readFileSync(join(installed, 'lock.yaml'), 'utf8') === lockfile) {
    expect(side.facts).toEqual(facts)
  } else {
    expect(side.facts.size).toBe(0)
    const current = { revision, lockfile, side }
    expect(compareRevisions(current, current).result).toBe('incomplete')
  }
})

it('gives no answer for a revision that does not exist', () => {
  expect(() => readRevision(root, 'no-such-revision')).toThrow()
})

it('never borrows installed package metadata from an unrelated lockfile', () => {
  const checkout = mkdtempSync(join(tmpdir(), 'fac-556-install-'))
  try {
    const store = join(checkout, 'node_modules/.pnpm')
    const zod = [...side.lock.packages.keys()].find((id) => id.startsWith('zod@'))
    if (!zod) throw new Error('the installed test fixture needs zod')
    const directory = join(store, zod, 'node_modules/zod')
    mkdirSync(directory, { recursive: true })
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ name: 'zod', version: zod.slice(4), license: 'MIT' }))
    writeFileSync(join(store, 'lock.yaml'), 'unrelated installation')
    const unrelated = readRevision(root, revision, checkout)
    expect(unrelated.side.facts.size).toBe(0)
    expect(compareRevisions(unrelated, { revision, lockfile, side })).toMatchObject({ result: 'incomplete' })
    writeFileSync(join(store, 'lock.yaml'), lockfile)
    expect(readRevision(root, revision, checkout).side.facts.get(zod)).toEqual({ license: 'MIT', installScript: false })
  } finally {
    rmSync(checkout, { recursive: true, force: true })
  }
})
