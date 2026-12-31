import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EXCEPTIONS_FILE, EXIT, runCheck } from './command.ts'

const ESCAPE = 'export const user = JSON.parse("{}")'
const STRICT = {
  strict: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true, noImplicitOverride: true,
  noImplicitReturns: true, noFallthroughCasesInSwitch: true, noEmit: true, types: [],
}
const exception = (code: string) => ({ file: 'inferOS/libs/a.ts', rule: 'unsafe-any', code, reason: 'Reviewed for this test.' })

let root: string
const git = (...args: string[]) => execFileSync('git', [
  '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args,
], { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim()

function put(path: string, content: unknown): void {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), typeof content === 'string' ? content : JSON.stringify(content))
}

function check(): { code: number; output: string } {
  const lines: string[] = []
  const code = runCheck(root, (line) => lines.push(line))
  return { code, output: lines.join('\n') }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'inferos-strict-'))
  git('init', '-q')
  put('tsconfig.json', { compilerOptions: { strict: true } })
  put('packages/a/tsconfig.json', { extends: '../../tsconfig.json' })
  git('add', '.')
  git('commit', '-q', '-m', 'upstream')
  put('inferOS/upstream.json', { commit: git('rev-parse', 'HEAD') })
  put('inferOS/tsconfig.json', { compilerOptions: STRICT, include: ['libs'] })
  put('inferOS/libs/a.ts', 'export const a = 1')
  put(EXCEPTIONS_FILE, { exceptions: [] })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('runCheck', () => {
  it('passes a clean project', () => {
    expect(check()).toEqual({ code: EXIT.clean, output: 'inferOS-workflow-10-strict-types: passed, 1 files checked' })
  })

  it('names the place and rule of a violation without printing the code', () => {
    put('inferOS/libs/a.ts', ESCAPE)
    const { code, output } = check()
    expect(code).toBe(EXIT.violation)
    expect(output).toContain('inferOS/libs/a.ts:1 unsafe-any')
    expect(output).not.toContain('JSON.parse')
  })

  it('accepts a reviewed exception once', () => {
    put(EXCEPTIONS_FILE, { exceptions: [exception(ESCAPE)] })
    put('inferOS/libs/a.ts', ESCAPE)
    expect(check().code).toBe(EXIT.clean)

    put('inferOS/libs/a.ts', `${ESCAPE}\nexport function again() {\n  ${ESCAPE.replace('export ', '')}\n  return user\n}`)
    expect(check().code).toBe(EXIT.violation)
  })

  it('rejects an exception that matches nothing', () => {
    put(EXCEPTIONS_FILE, { exceptions: [exception('gone()')] })
    expect(check()).toMatchObject({ code: EXIT.violation, output: expect.stringContaining('stale-exception') })
  })

  it.each([
    ['a missing setting', { ...STRICT, noUncheckedIndexedAccess: undefined }, 'noUncheckedIndexedAccess'],
    ['part of strict switched off', { ...STRICT, strictNullChecks: false }, 'strictNullChecks'],
  ])('rejects %s', (_, compilerOptions, name) => {
    put('inferOS/tsconfig.json', { compilerOptions, include: ['libs'] })
    expect(check()).toMatchObject({ code: EXIT.violation, output: expect.stringContaining(`${name} must stay on`) })
  })

  it.each(['inferOS/libs/b.js', 'inferOS/apps/c.ts'])('rejects %s, which the build leaves out', (file) => {
    put(file, 'export const b = 1')
    expect(check()).toMatchObject({ code: EXIT.violation, output: expect.stringContaining(`${file}:1 unchecked-file`) })
  })

  it.each(['tsconfig.json', 'packages/a/tsconfig.json'])('rejects a change to upstream %s', (file) => {
    put(file, { compilerOptions: { strict: false } })
    expect(check()).toMatchObject({ code: EXIT.violation, output: expect.stringContaining(`${file}:1 upstream-settings`) })
  })

  it.each([
    ['a package is not installed', 'inferOS/libs/a.ts', 'import "x"\nimport { y } from "not-installed"\nexport { y }'],
    ['the upstream commit is not in the clone', 'inferOS/upstream.json', { commit: '0'.repeat(40) }],
    ['the exceptions file is malformed', EXCEPTIONS_FILE, { exceptions: [{ file: 'a' }] }],
    ['the compiler settings cannot be read', 'inferOS/tsconfig.json', '{'],
  ])('is incomplete, not clean, when %s', (_, file, content) => {
    put(file, content)
    expect(check()).toMatchObject({ code: EXIT.incomplete, output: expect.stringContaining('incomplete') })
  })
})
