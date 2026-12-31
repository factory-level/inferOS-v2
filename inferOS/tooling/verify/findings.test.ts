import { describe, expect, it } from 'vitest'
import { readFindings, readReason, scrub } from './findings.ts'

// Joined here so that no scan mistakes this file for a leak.
const join = (...parts: string[]) => parts.join('')

describe('scrub', () => {
  it.each([
    ['an API key', join('sk-', 'abcdefghij', '0123456789')],
    ['a GitHub token', join('ghp_', 'abcdefghij', '0123456789')],
    ['a cloud key', join('AKIA', 'Z7QK3MWN5XRT2HJB')],
    ['a long key without a known prefix', 'a1b2c3d4e5f6'.repeat(4)],
  ])('hides %s', (_name, secret) => {
    expect(scrub(`libs/a.ts:1 rule: found ${secret} here`)).toBe('libs/a.ts:1 rule: found [redacted] here')
  })

  it('hides a password in a URL and the name of a home folder', () => {
    expect(scrub('https://me:hunter2@example.com')).toBe('https://[redacted]@example.com')
    expect(scrub(join('/ho', 'me/someone/repo/a.ts'))).toBe('~/repo/a.ts')
  })

  it('keeps ordinary findings', () => {
    const line = 'inferOS/domains/a-long-folder-name/another-long-name.ts:12 TS2322: wrong type'
    expect(scrub(line)).toBe(line)
  })
})

describe('readFindings', () => {
  it('drops stack frames and lines that name no place', () => {
    const output = 'starting\ninferOS/a.ts:1 rule: wrong\n    at run (inferOS/b.ts:2:3)\n1 violation\n'
    expect(readFindings(output)).toEqual({ findings: ['inferOS/a.ts:1 rule: wrong'], omitted: 0 })
  })

  it('falls back to the last lines when none names a place', () => {
    expect(readFindings('one\ntwo\n').findings).toEqual(['one', 'two'])
    expect(readFindings('1\n2\n3\n4\n5\n6\n').findings).toEqual(['2', '3', '4', '5', '6'])
  })
  it('keeps a file in the root folder and a path pattern', () => {
    expect(readFindings('chatter\nAGENTS.override.md: personal\nCodex can read **/.env\n').findings)
      .toEqual(['AGENTS.override.md: personal', 'Codex can read **/.env'])
  })

  it('counts what it leaves out', () => {
    const output = Array.from({ length: 25 }, (_, index) => `libs/a.ts:${index} rule: wrong`).join('\n')
    expect(readFindings(output)).toMatchObject({ findings: { length: 20 }, omitted: 5 })
  })
})

it('gives the reason for a missing verdict', () => {
  expect(readReason('warming up\ncheck: incomplete, no model\n    at x (a/b.ts:1:1)\n')).toBe('check: incomplete, no model')
  expect(readReason('')).toBe('it printed nothing')
})
