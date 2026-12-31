import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFixture, EQUIVALENT_TITLE, type Fixture } from './fixture.ts'

const FIELDS = 'generated/form-fields.ts'
const TITLE = 'generated/suggest-title.ts'
const SPEC = 'draft-form.spec.json'
const MANIFEST = 'generated.manifest.json'

// Each test starts the real command up to five times, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 })

let form: Fixture
beforeEach(() => { form = createFixture() })
afterEach(() => form.remove())

const expectRun = (args: string[], status: number, output: string) => {
  const result = form.run(...args)
  expect(result.output).toContain(output)
  expect(result.status).toBe(status)
}

describe('rendered files', () => {
  it('match their spec as committed', () => expectRun(['--check'], 0, '0 violations'))

  it('are flagged after a direct edit, which the check leaves in place', () => {
    form.replace(FIELDS, '"Title"', '"Headline"')
    const edited = form.read(FIELDS)
    expectRun(['--check'], 1, `${FIELDS}: does not match ${SPEC}`)
    expect(form.read(FIELDS)).toBe(edited)
  })

  it('keep a correction made in the spec, and lose one made in the output', () => {
    form.replace(SPEC, '"Title"', '"Headline"')
    form.replace(FIELDS, '"Body"', '"Text"')
    expectRun(['--check'], 1, FIELDS)
    expectRun([], 0, `wrote apps/draft-form/${FIELDS}`)
    const first = form.read(FIELDS)
    expect(first).toContain('"Headline"')
    expect(first).not.toContain('"Text"')
    expect(form.run().output).not.toContain('wrote')
    expect(form.read(FIELDS)).toBe(first)
    expectRun(['--check'], 0, '0 violations')
  })

  it('are flagged when missing, and rebuilt without touching anything else', () => {
    const handwritten = ['save-form.ts', 'draft-form.test.ts', SPEC, MANIFEST, TITLE]
    const before = handwritten.map(form.read)
    const original = form.read(FIELDS)
    rmSync(form.at(FIELDS))
    expectRun(['--check'], 1, FIELDS)
    expectRun([], 0, 'wrote')
    expect(form.read(FIELDS)).toBe(original)
    expect(handwritten.map(form.read)).toEqual(before)
  })

  it('are left alone when the spec is broken or the generator has moved on', () => {
    const original = form.read(FIELDS)
    form.replace(SPEC, '"textarea"', '"slider"')
    expectRun([], 1, 'is not a valid spec')
    form.replace(MANIFEST, '"generatorRevision": 1', '"generatorRevision": 2')
    expectRun([], 1, 'names another version of form-fields')
    expect(form.read(FIELDS)).toBe(original)
  })
})

describe('recorded model output', () => {
  it('is flagged after a direct edit, even one that behaves the same', () => {
    form.write(TITLE, EQUIVALENT_TITLE)
    expectRun(['--check'], 1, 'was edited after it was recorded')
    expectRun([], 1, 'was edited after it was recorded')
    expect(form.read(TITLE)).toBe(EQUIVALENT_TITLE)
  })

  it('is flagged when its prompt changes', () => {
    form.write('suggest-title.prompt.md', 'Something else')
    expectRun(['--check'], 1, 'changed after this was recorded')
  })

  it('may be replaced by different code that behaves the same', () => {
    form.write(TITLE, EQUIVALENT_TITLE)
    expectRun(['record', form.at(MANIFEST), TITLE, '--revision', '2'], 0, 'recorded')
    expect(form.read(MANIFEST)).toContain('"modelRevision": "2"')
    expectRun(['--check'], 0, '0 violations')
  })

  it('may not be replaced by code that behaves differently', () => {
    const before = form.read(MANIFEST)
    form.write(TITLE, EQUIVALENT_TITLE.replace('Untitled', 'No title'))
    expectRun(['record', form.at(MANIFEST), TITLE, '--revision', '2'], 1, 'gave "No title", not "Untitled"')
    expect(form.read(MANIFEST)).toBe(before)
  })
})

describe('files that are not ours to generate', () => {
  it('ignores the copies that a failed mutation run leaves behind', () => {
    const copy = join(form.base, 'inferOS/.stryker-tmp/sandbox-1/apps/draft-form')
    cpSync(form.at(''), copy, { recursive: true })
    writeFileSync(join(copy, FIELDS), 'changed by Stryker')
    expectRun(['--check'], 0, '2 generated files, 0 violations')
  })

  it('reports a handwritten file in generated/ and keeps it', () => {
    form.write('generated/notes.ts', 'export {}\n')
    expectRun([], 1, 'generated/notes.ts: no generated.manifest.json lists it')
    expect(form.read('generated/notes.ts')).toBe('export {}\n')
  })

  it.each(['../../../packages/router/worker-configuration.d.ts', 'generated/../../../../packages/router/worker-configuration.d.ts'])(
    'refuses to write %s', (output) => {
      const upstream = join(form.base, 'packages/router/worker-configuration.d.ts')
      mkdirSync(join(upstream, '..'), { recursive: true })
      writeFileSync(upstream, 'upstream')
      form.replace(MANIFEST, `"${FIELDS}"`, `"${output}"`)
      expectRun([], 1, 'upstream files keep their own generators')
      expect(readFileSync(upstream, 'utf8')).toBe('upstream')
    },
  )

  it('refuses to write through a link that leads out of the folder', () => {
    const outside = join(form.base, 'outside.ts')
    writeFileSync(outside, 'upstream')
    rmSync(form.at(FIELDS))
    symlinkSync(outside, form.at(FIELDS))
    expectRun([], 1, 'upstream files keep their own generators')
    expect(readFileSync(outside, 'utf8')).toBe('upstream')
  })

  it('does not create a file through a link whose target is missing', () => {
    const outside = join(form.base, 'missing.ts')
    rmSync(form.at(FIELDS))
    symlinkSync(outside, form.at(FIELDS))
    expect(form.run().status).not.toBe(0)
    expect(existsSync(outside)).toBe(false)
  })

  it('refuses to overwrite a handwritten file beside the manifest', () => {
    const before = form.read('save-form.ts')
    form.replace(MANIFEST, `"${FIELDS}"`, '"save-form.ts"')
    expectRun([], 1, 'generated files belong in generated/')
    expect(form.read('save-form.ts')).toBe(before)
  })
})

describe('a check that cannot run', () => {
  it('does not pass without a manifest', () => {
    rmSync(form.at(MANIFEST))
    expectRun(['--check'], 2, 'no generated.manifest.json found')
  })

  it('does not pass with an unreadable manifest', () => {
    form.write(MANIFEST, '{')
    expectRun(['--check'], 2, 'is not a valid manifest')
  })
})
