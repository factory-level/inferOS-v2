import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const FIXTURES = join(import.meta.dirname, 'fixtures')
const TSC = join(import.meta.dirname, '../../node_modules/.bin/tsc')

/** `file:line code` for each `// expect TS1234` comment. */
function expectedErrors(): string[] {
  return readdirSync(FIXTURES).filter((file) => file.endsWith('.ts')).flatMap((file) =>
    readFileSync(join(FIXTURES, file), 'utf8').split('\n').flatMap((line, index) => {
      const code = /\/\/ expect (TS\d+)$/.exec(line)?.[1]
      return code ? [`${file}:${index + 1} ${code}`] : []
    }))
}

it('gives each wrong fixture exactly its expected error, and the valid ones none', () => {
  const { status, stdout } = spawnSync(TSC, ['-p', '.', '--pretty', 'false'], { cwd: FIXTURES, encoding: 'utf8' })
  const actual = [...stdout.matchAll(/^(\S+)\((\d+),\d+\): error (TS\d+):/gm)]
    .map(([, file, line, code]) => `${file}:${line} ${code}`)
  const expected = expectedErrors()

  expect(expected).toHaveLength(4)
  expect(actual.toSorted()).toEqual(expected.toSorted())
  // An error without a file, such as a broken config, would not be in `actual`.
  expect(stdout.match(/error TS\d+/g)).toHaveLength(expected.length)
  expect(status).not.toBe(0)
})
