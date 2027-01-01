import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createFixture, type Fixture } from './fixture.ts'
import { raiseRequest } from './request.ts'

const ACCESS = 'inferOS/domains/places/access.ts'
/** Private places, as a made-up program that says whether a user may read them. */
const readableBy = (users: string) =>
  `const readers = ${users}\nconsole.log(readers.includes(process.argv[2] ?? '') ? 'may read' : 'refused')\n`

let fixture: Fixture
let base = ''
beforeEach(() => {
  fixture = createFixture()
  fixture.put(ACCESS, readableBy("['owner']"))
  base = fixture.commit()
})
afterEach(() => fixture.remove())

const raise = () => raiseRequest(fixture.root, base, 'passed')
const folder = () => join(fixture.root, '.git/inferos/change-requests')
const requests = () => readdirSync(folder()).map((name) => readFileSync(join(folder(), name), 'utf8'))
const readAs = (user: string) =>
  spawnSync(process.execPath, [join(fixture.root, ACCESS), user], { encoding: 'utf8' }).stdout.trim()

it('asks nothing about a routine edit', () => {
  fixture.put('inferOS/domains/drafts/save.ts', 'export const a = 2\n')
  expect(raise()).toBeUndefined()
})

it('asks once when a second user gets access to private places', () => {
  expect(readAs('second-user')).toBe('refused')
  fixture.put(ACCESS, readableBy("['owner', 'second-user']"))
  expect(readAs('second-user')).toBe('may read')

  expect(raise()).toContain('Decision needed before merge')
  expect(raise()).toBeUndefined()
  fixture.put('inferOS/libs/a.ts', 'export const a = 2\n')
  expect(raise()).toBeUndefined()
  fixture.commit()
  expect(raise()).toBeUndefined()
  expect(requests()).toHaveLength(1)
  expect(requests()[0]).toContain('critical-cross-user-access')
  expect(requests()[0]).toContain('approve once, request changes or reject')
})

it('groups every finding, and asks again when a reviewed file changes', () => {
  fixture.put(ACCESS, readableBy("['owner', 'second-user']"))
  fixture.put('.github/workflows/check.yml', 'name: weaker\n')
  fixture.put('packages/gatekeeper-one/src/read.ts', 'export {}\n')
  fixture.put('packages/gatekeeper-two/src/write.ts', 'export {}\n')
  expect(raise()).toContain('need a maintainer')
  expect(requests()).toHaveLength(1)
  expect(requests()[0]).toContain('protected-checks')
  expect(requests()[0]).toContain('gatekeeper-one/src/read.ts')
  expect(requests()[0]).toContain('gatekeeper-two/src/write.ts')
  fixture.put(ACCESS, readableBy("['owner', 'second-user', 'third-user']"))
  expect(raise()).toContain('need a maintainer')
  expect(requests()).toHaveLength(2)
})

it('asks nothing once the change is taken back', () => {
  fixture.put(ACCESS, readableBy("['owner', 'second-user']"))
  expect(raise()).toBeDefined()
  fixture.put(ACCESS, readableBy("['owner']"))
  expect(readAs('second-user')).toBe('refused')
  expect(raise()).toBeUndefined()
})

it('shows no file content', () => {
  fixture.put(ACCESS, `${readableBy("['owner', 'second-user']")}// 12 Private Street\n`)
  expect(raise()).toBeDefined()
  expect(requests()[0]).not.toContain('Private Street')
  expect(requests()[0]).not.toContain('second-user')
})

it('still tells the person when the request cannot be saved', () => {
  mkdirSync(join(fixture.root, '.git/inferos'), { recursive: true })
  writeFileSync(folder(), 'a file where the folder belongs')
  fixture.put(ACCESS, readableBy("['owner', 'second-user']"))
  expect(raise()).toContain('could not be saved')
})

it('throws when the base is unknown', () => {
  expect(() => raiseRequest(fixture.root, 'missing', 'passed')).toThrow()
})
