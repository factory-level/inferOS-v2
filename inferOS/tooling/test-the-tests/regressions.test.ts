import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { implementations, knownBad } from '../deep-interfaces/subjects.ts'
import { regressions } from './regressions.ts'
import { search } from './search.ts'
import { runSteps } from './steps.ts'

const broken = (name: string) => {
  const subject = knownBad[name]
  if (subject === undefined) throw new Error(`no broken implementation is called ${name}`)
  return subject.open
}

it('keeps a regression for a wrong comparison and for missing validation', () => {
  expect(regressions.map(({ foundOn }) => foundOn))
    .toEqual(expect.arrayContaining(['bad-ignores-revision', 'bad-accepts-invalid']))
})

describe.each(regressions)('the case found on $foundOn', ({ foundOn, seed, steps }) => {
  it('is found again, step for step, from its seed', async () => {
    expect((await search(broken(foundOn), seed))?.steps).toEqual(steps)
  }, 120_000)

  it('fails on the broken implementation', async () => {
    await expect(runSteps(broken(foundOn), steps)).rejects.toThrow()
  })

  it.each(Object.entries(implementations))('passes on %s', async (_name, open) => {
    await runSteps(open, steps)
  })
})

it('takes only types from the code it checks, and `allowAll` to test it', () => {
  const imports = readdirSync(import.meta.dirname)
    .filter((file) => file.endsWith('.ts'))
    .flatMap((file) => readFileSync(join(import.meta.dirname, file), 'utf8').split('\n'))
    .filter((line) => /\bfrom '[^']*\/(?:domains|infra)\//.test(line))
  expect(imports.length).toBeGreaterThan(0)
  expect(imports.filter((line) => !/^import (?:type|\{ allowAll,) .*\/domains\/drafts\/index\.ts'$/.test(line))).toEqual([])
})
