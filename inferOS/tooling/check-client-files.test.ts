import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { scanFile, scanRepository } from './check-client-files.ts'

// Bad values are joined at run time, so this file passes the check it tests.
const join2 = (...parts: string[]) => parts.join('')

describe('scanFile', () => {
  it.each([
    '.claude/settings.local.json', 'packages/x/CLAUDE.local.md', 'AGENTS.override.md',
    '.codex/auth.json', '.env', 'inferOS/.dev.vars', '.env.local',
  ])('rejects the personal file %s', (path) => {
    expect(scanFile(path, '')).toEqual([{ path, rule: 'personal-file' }])
  })

  it.each(['.claude/settings.json', '.codex/config.toml', 'inferOS/docs/dev.vars.example', '.env.example'])(
    'allows the shared file %s', (path) => {
      expect(scanFile(path, '')).toEqual([])
    })

  it.each([
    ['home-path', join2('path = "/ho', 'me/someone/tool"')],
    ['home-path', join2('/Us', 'ers/someone/tool')],
    ['token', join2('sk', '-ant-', 'a'.repeat(24))],
    ['token', join2('gh', 'p_', 'a'.repeat(36))],
    ['token', join2('-----BEGIN ', 'PRIVATE KEY-----')],
    ['model-endpoint', join2('"ANTHROPIC_BASE', '_URL": "x"')],
    ['model-endpoint', join2('openai_base', '_url = "x"')],
    ['model-endpoint', join2('[model_', 'providers.local]')],
    ['model-endpoint', join2('http://localhost:', '11434')],
  ])('finds a %s and gives its line', (rule, bad) => {
    expect(scanFile('.codex/config.toml', `ok\n${bad}\n`))
      .toEqual([{ path: '.codex/config.toml', line: 2, rule }])
  })

  it('does not read upstream source, whose tests hold fake tokens', () => {
    expect(scanFile('packages/x/src/a.test.ts', join2('gh', 'p_', 'a'.repeat(36)))).toEqual([])
  })
})

describe('scanRepository', () => {
  const roots: string[] = []
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  })

  function repository(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'client-files-'))
    roots.push(root)
    execFileSync('git', ['init', '-q', root])
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    return root
  }

  it('finds a file that is not committed yet', () => {
    expect(scanRepository(repository({ 'AGENTS.override.md': 'mine' })))
      .toEqual([{ path: 'AGENTS.override.md', rule: 'personal-file' }])
  })

  it('ignores a personal file that git ignores, until it is tracked', () => {
    const root = repository({ '.gitignore': 'CLAUDE.local.md\n', 'CLAUDE.local.md': 'mine' })
    expect(scanRepository(root)).toEqual([])
    execFileSync('git', ['-C', root, 'add', '-f', 'CLAUDE.local.md'])
    expect(scanRepository(root)).toEqual([{ path: 'CLAUDE.local.md', rule: 'personal-file' }])
  })

  it('throws, not passes, when there is nothing to scan', () => {
    expect(() => scanRepository(repository({}))).toThrow('no files')
  })
})
