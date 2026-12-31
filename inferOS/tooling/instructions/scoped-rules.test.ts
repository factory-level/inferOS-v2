import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { guidanceFor, touchedFiles } from './scoped-rules.ts'

let root = ''
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'inferos-scoped-rules-'))
  mkdirSync(join(root, '.claude/rules'), { recursive: true })
  mkdirSync(join(root, 'src/deep'), { recursive: true })
  for (const file of ['src/a.test.ts', 'src/a.ts', 'src/deep/b.test.ts']) writeFileSync(join(root, file), '')
  writeFileSync(join(root, '.claude/rules/tests.md'), '---\npaths:\n  - "src/**/*.test.ts"\n---\n\n- Test rule.\n')
  writeFileSync(join(root, '.claude/rules/sql.md'), '---\npaths:\n  - "src/**/*.{sql,ddl}"\n---\n\n- SQL rule.\n')
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const patch = (body: string) => `*** Begin Patch\n${body}\n*** End Patch`
const shell = (command: string, cwd = root) => touchedFiles(root, cwd, 'Bash', command)

describe('touchedFiles', () => {
  it.each([
    ['cat src/a.test.ts', ['src/a.test.ts']],
    [`sed -n '1,20p' "src/a.ts"; head src/a.test.ts|wc`, ['src/a.ts', 'src/a.test.ts']],
    ['cd src && cat deep/b.test.ts', ['src/deep/b.test.ts']],
    ['rg --files src', []],
    ['cat src/missing.test.ts', []],
    ['cat /etc/hostname ../../etc/hostname', []],
  ])('finds the files in: %s', (command, expected) => {
    expect(shell(command)).toEqual(expected)
  })

  it("starts from the call's own folder", () => {
    expect(shell('cat b.test.ts', join(root, 'src/deep'))).toEqual(['src/deep/b.test.ts'])
  })

  it('reads added, moved and absolute paths from a patch', () => {
    const body = `*** Add File: src/new.sql\n+x\n*** Update File: ${root}/src/a.ts\n*** Move to: src/c.ts\n@@\n+y`
    expect(touchedFiles(root, root, 'apply_patch', patch(body))).toEqual(['src/new.sql', 'src/a.ts', 'src/c.ts'])
  })
})

describe('guidanceFor', () => {
  it('gives each matching rule once, and only those', () => {
    expect(guidanceFor(root, ['src/a.test.ts', 'src/deep/b.test.ts']))
      .toBe('.claude/rules/tests.md applies to src/a.test.ts:\n\n- Test rule.')
    expect(guidanceFor(root, ['src/x.ddl'])).toContain('- SQL rule.')
    expect(guidanceFor(root, ['src/a.ts', 'other/a.test.ts'])).toBe('')
    expect(guidanceFor(root, [])).toBe('')
  })
})

describe('the hook', () => {
  const hook = (input: string) => {
    const { status, stdout } = spawnSync('node', [join(import.meta.dirname, 'scoped-rules-hook.ts')], { input, encoding: 'utf8' })
    return { status, stdout }
  }
  const call = (command: string) => JSON.stringify({
    hook_event_name: 'PostToolUse', cwd: resolve(import.meta.dirname, '../../..'), tool_name: 'Bash', tool_input: { command },
  })

  it("gives this repository's test rule for a test file and nothing for other files", () => {
    const { status, stdout } = hook(call('cat inferOS/tooling/instructions/rules.test.ts'))
    expect(status).toBe(0)
    expect(JSON.parse(stdout)).toMatchObject({ hookSpecificOutput: {
      hookEventName: 'PostToolUse', additionalContext: expect.stringContaining('Write expected values by hand') } })
    expect(hook(call('cat inferOS/tooling/instructions/rules.ts'))).toEqual({ status: 0, stdout: '' })
  })

  it('warns and lets the agent go on when it cannot read the call', () => {
    const { status, stdout } = hook('not json')
    expect(status).toBe(0)
    expect(JSON.parse(stdout)).toEqual({ systemMessage: expect.stringContaining('were not loaded') })
  })
})
