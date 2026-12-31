import { symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EXIT, runCheck } from './check.ts'
import type { Exception } from './exceptions.ts'
import { createFixture, type Fixture } from './fixture.ts'

let fixture: Fixture
beforeEach(() => { fixture = createFixture() })
afterEach(() => fixture.remove())

function check(exceptions: Exception[] = []): { code: number; output: string } {
  const lines: string[] = []
  const code = runCheck(fixture.root, (line) => lines.push(line), exceptions)
  return { code, output: lines.join('\n') }
}

describe('runCheck', () => {
  it('passes supported imports', () => {
    expect(check()).toEqual({ code: EXIT.clean, output: 'inferOS-workflow-03-import-fences: passed, 3 files checked' })
  })

  it('names the file, line, rule and module of a prohibited import', () => {
    fixture.put('inferOS/domains/bad.ts', "\nimport { store } from '../infra/store.ts'\nexport { store }")
    const { code, output } = check()
    expect(code).toBe(EXIT.violation)
    expect(output).toContain("inferOS/domains/bad.ts:2 layer-order: '../infra/store.ts': domains/ may not import inferOS/infra/store.ts")
  })

  it('ignores lint-disable comments', () => {
    fixture.put('inferOS/domains/bad.ts', "// oxlint-disable\nimport '#infra/store.ts' // oxlint-disable-line")
    expect(check()).toMatchObject({ code: EXIT.violation, output: expect.stringContaining('bad.ts:2 layer-order') })
  })

  it.each([
    ['a computed import in a layer', 'inferOS/infra/a.ts', 'export const load = (name: string) => import(name)', 'hidden-import'],
    ['code outside every layer', 'inferOS/extra/a.ts', 'export const a = 1', 'unplaced-file'],
    ['an upstream import of fork code', 'packages/kernel/src/a.ts', "import '../../../inferOS/libs/text.ts'", 'upstream-to-fork'],
    ['a tsconfig path alias', 'inferOS/tsconfig.json', '{ "compilerOptions": { "paths": { "k/*": ["../packages/kernel/*"] } } } // note', 'hidden-alias'],
    ['a second package', 'inferOS/libs/package.json', '{}', 'hidden-alias'],
    ['a renamed dependency', 'inferOS/package.json', '{ "dependencies": { "k": "link:../packages/kernel" } }', 'hidden-alias'],
    ['a renamed workspace dependency', 'inferOS/package.json', '{ "dependencies": { "k": "workspace:@gadgets/kernel@*" } }', 'hidden-alias'],
  ])('rejects %s', (_, file, content, rule) => {
    fixture.put(file, content)
    expect(check()).toMatchObject({ code: EXIT.violation, output: expect.stringContaining(`${file}:1 ${rule}`) })
  })

  it('allows ordinary dependency versions', () => {
    fixture.put('inferOS/package.json', '{ "dependencies": { "a": "^1.0.0", "b": "catalog:", "c": "workspace:*" } }')
    expect(check().code).toBe(EXIT.clean)
  })

  it('leaves sample projects in tooling alone', () => {
    fixture.put('inferOS/tooling/fixtures/package.json', '{ "name": "sample" }')
    expect(check().code).toBe(EXIT.clean)
  })

  it('rejects a symbolic link', () => {
    symlinkSync(join(fixture.root, 'packages/kernel/src'), join(fixture.root, 'inferOS/libs/kernel'))
    expect(check()).toMatchObject({ code: EXIT.violation, output: expect.stringContaining('inferOS/libs/kernel:1 hidden-alias') })
  })

  it('is incomplete, not clean, when it cannot read what it needs', () => {
    fixture.put('inferOS/package.json', '{')
    expect(check()).toMatchObject({ code: EXIT.incomplete, output: expect.stringContaining('incomplete') })
  })
})

describe('exceptions', () => {
  const exception = { file: 'inferOS/domains/old.ts', specifier: '../infra/store.ts', reason: 'Fixture.' }
  beforeEach(() => fixture.put(exception.file, "import '../infra/store.ts'"))

  it('covers the reviewed import', () => expect(check([exception]).code).toBe(EXIT.clean))

  it.each([
    ['another import in the same file', exception.file, "import '../infra/store.ts'\nimport '../infra/other.ts'"],
    ['the same import in another file', 'inferOS/domains/new.ts', "import '../infra/store.ts'"],
  ])('does not cover %s', (_, file, content) => {
    fixture.put(file, content)
    expect(check([exception])).toMatchObject({ code: EXIT.violation, output: expect.stringContaining('1 violation(s)') })
  })

  it('fails once it matches nothing', () => {
    fixture.put(exception.file, 'export const fixed = 1')
    expect(check([exception])).toMatchObject({ code: EXIT.violation, output: expect.stringContaining('stale-exception') })
  })
})
