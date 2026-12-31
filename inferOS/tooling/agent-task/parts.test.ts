import { homedir } from 'node:os'
import { describe, expect, it } from 'vitest'
import { clients } from './clients.ts'
import { redact } from './redact.ts'

describe('client reports', () => {
  it('reads cost and all token kinds from Claude Code', () => {
    const stdout = JSON.stringify({
      type: 'result', is_error: true, result: 'Stopped.', total_cost_usd: 0.5,
      usage: { input_tokens: 1, output_tokens: 2, cache_creation_input_tokens: 3, cache_read_input_tokens: 4 },
    })
    expect(clients.claude.read(stdout)).toEqual({ usage: { costUsd: 0.5, tokens: 10 }, failed: true, lastMessage: 'Stopped.' })
  })

  it('reads tokens, failure and the last message from Codex', () => {
    const stdout = [
      '{"type":"thread.started"}',
      '{"type":"item.completed","item":{"type":"agent_message","text":"first"}}',
      '{"type":"item.completed","item":{"type":"agent_message","text":"last"}}',
      '{"type":"turn.completed","usage":{"input_tokens":10,"cached_input_tokens":8,"output_tokens":5}}',
      '{"type":"turn.failed","error":{"message":"x"}}',
      '{"type":"turn.comp',
    ].join('\n')
    expect(clients.codex.read(stdout)).toEqual({ usage: { tokens: 15 }, failed: true, lastMessage: 'last' })
  })

  it.each(['', 'not JSON', '{"usage":{"input_tokens":"many"},"total_cost_usd":-1}', '{"type":"turn.completed","usage":null}'])(
    'treats output it does not understand as unknown usage: %s', (stdout) => {
      expect(clients.claude.read(stdout).usage).toEqual({})
      expect(clients.codex.read(stdout).usage).toEqual({})
    })
})

it('redacts likely secrets and the home folder', () => {
  // Built from parts so that secret scanners do not flag this file.
  const key = ['sk', 'a'.repeat(24)].join('-')
  const text = redact(`${key}\nAuthorization: Bearer ${'b'.repeat(20)}\nDB_PASSWORD="${'c'.repeat(8)}"\n${homedir()}/work\nexpected 3, got 4`)
  expect(text).not.toMatch(/a{24}|b{20}|c{8}/)
  expect(text).not.toContain(homedir())
  expect(text).toContain('expected 3, got 4')
})
