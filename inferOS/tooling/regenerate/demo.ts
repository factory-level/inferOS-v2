// node inferOS/tooling/regenerate/demo.ts
// Runs the real command on throwaway copies of the draft form, for passing and known-bad cases.
// Exits 0 only if every step ended as expected.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { check, missedChecks, title } from '../shared/demo.ts'
import { createFixture, EQUIVALENT_TITLE, type Fixture } from './fixture.ts'

const FIELDS = 'generated/form-fields.ts'
const TITLE = 'generated/suggest-title.ts'
const SPEC = 'draft-form.spec.json'
const MANIFEST = 'generated.manifest.json'

function step(form: Fixture, args: string[], expected: number): void {
  const { status, output } = form.run(...args)
  console.log(`$ regenerate ${args.join(' ').replaceAll(form.base, '<copy>')}`)
  console.log(output.trimEnd().replaceAll(form.base, '<copy>'))
  check(`exit ${status}, expected ${expected}`, status === expected)
}

function scenario(name: string, run: (form: Fixture) => void): void {
  title(name)
  const form = createFixture()
  try {
    run(form)
  } finally {
    form.remove()
  }
}

scenario('As committed', (form) => step(form, ['--check'], 0))

scenario('A direct edit to a generated file is flagged', (form) => {
  form.replace(FIELDS, '"Title"', '"Headline"')
  step(form, ['--check'], 1)
})

scenario('A correction in the spec survives regenerating twice', (form) => {
  form.replace(SPEC, '"Title"', '"Headline"')
  step(form, ['--check'], 1)
  step(form, [], 0)
  step(form, [], 0)
  step(form, ['--check'], 0)
  check('the generated file has the new label', form.read(FIELDS).includes('"Headline"'))
})

scenario('A direct edit to recorded model output (synthetic) is flagged', (form) => {
  form.write(TITLE, EQUIVALENT_TITLE)
  step(form, ['--check'], 1)
})

scenario('New model output (synthetic) is accepted when it behaves the same', (form) => {
  form.write(TITLE, EQUIVALENT_TITLE)
  step(form, ['record', form.at(MANIFEST), TITLE, '--revision', '2'], 0)
  step(form, ['--check'], 0)
})

scenario('New model output (synthetic) is refused when it behaves differently', (form) => {
  form.write(TITLE, EQUIVALENT_TITLE.replace('Untitled', 'No title'))
  step(form, ['record', form.at(MANIFEST), TITLE, '--revision', '2'], 1)
})

scenario('A manifest cannot claim an upstream file', (form) => {
  const upstream = join(form.base, 'packages/router/worker-configuration.d.ts')
  mkdirSync(join(upstream, '..'), { recursive: true })
  writeFileSync(upstream, 'upstream')
  form.replace(MANIFEST, `"${FIELDS}"`, '"../../../packages/router/worker-configuration.d.ts"')
  step(form, [], 1)
  check('the upstream file is unchanged', readFileSync(upstream, 'utf8') === 'upstream')
})

const unexpected = missedChecks()
console.log(unexpected === 0 ? '\nEvery step ended as expected.' : `\n${unexpected} step(s) did not end as expected.`)
process.exitCode = unexpected === 0 ? 0 : 1
