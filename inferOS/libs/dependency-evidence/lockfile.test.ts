import { describe, expect, it } from 'vitest'
import { AFTER, BEFORE, GEO, MATH, TEXT } from './fixtures.ts'
import { parseLockfile, productionGraph, productionTree, readBuildPermissions } from './lockfile.ts'

describe('reading a lockfile', () => {
  it('follows production dependencies through workspace links and leaves out dev tools', () => {
    const tree = productionTree(parseLockfile(AFTER), 'app')
    expect([...tree.keys()].toSorted()).toEqual([GEO, MATH, TEXT])
    expect(tree.get(GEO)?.dependsOn).toEqual([MATH])
  })

  it('leaves out a package that only an unrelated workspace uses', () => {
    expect([...productionTree(parseLockfile(AFTER), 'shared').keys()]).toEqual([TEXT])
  })

  it('visits a linked workspace once even if it links back', () => {
    const cyclic = AFTER.replace('  shared:\n    dependencies:', '  shared:\n    dependencies:\n      app:\n        version: link:../app')
    const { workspaces, tree } = productionGraph(parseLockfile(cyclic), 'app')
    expect([...workspaces]).toEqual(['app', 'shared'])
    expect([...tree.keys()].toSorted()).toEqual([GEO, MATH, TEXT])
  })

  it.each([
    ['an unknown version', AFTER.replace("lockfileVersion: '9.0'", "lockfileVersion: '10.0'")],
    ['a dependency with no package', AFTER.replace("      '@example/math': 2.0.0", "      '@example/math': 2.0.1")],
    ['syntax it does not know', `${AFTER}\n? complex key\n`],
    ['a package listed twice', `${AFTER}\n  '${MATH}': {}\n`],
    ['an empty file', ''],
  ])('gives no answer for %s', (_name, text) => {
    expect(() => productionTree(parseLockfile(text), 'app')).toThrow()
  })

  it('gives no answer for a workspace that is not in the lockfile', () => {
    expect(() => productionTree(parseLockfile(BEFORE), 'missing')).toThrow(/missing/)
  })
})

it('reads which packages may run install scripts, and refuses a file that does not say', () => {
  const permissions = readBuildPermissions("packages:\n  - app\nallowBuilds:\n  # why\n  '@example/a': true\n  b: false\ncatalog:\n  c: 1\n")
  expect([...permissions]).toEqual([['@example/a', true], ['b', false]])
  expect(() => readBuildPermissions('packages:\n  - app\n')).toThrow(/allowBuilds/)
})
