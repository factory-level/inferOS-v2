import { describe, expect, it } from 'vitest'
import { binding } from './fixture.ts'
import { type Command, decodeCommand, decodeReply, encode, MAX_MESSAGE_LENGTH, type Reply } from './protocol.ts'

const tool = { name: 'notes.append', description: 'Append a synthetic note', inputSchema: { type: 'object' } }
const start: Command = { version: 1, id: 'm-2', binding, type: 'run.start', prompt: 'Hello', tools: [tool] }
const cancel: Command = { version: 1, id: 'm-4', binding, type: 'run.cancel' }
const result: Command = {
  version: 1, id: 'm-5', binding, type: 'tool.result', callId: 'call-1', result: { status: 'completed', output: { ok: [1, null] } },
}
const COMMANDS: Command[] = [
  { version: 1, id: 'm-1', binding, type: 'client.describe' },
  start,
  { version: 1, id: 'm-3', binding, type: 'run.attach', afterSequence: 0 },
  cancel,
  result,
]
const refused: Reply = { version: 1, type: 'request.refused', replyTo: null, code: 'invalid_message' }
const REPLIES: Reply[] = [
  refused,
  { version: 1, type: 'client.described', replyTo: 'm-1', binding, status: { availability: 'missing' } },
  { version: 1, type: 'run.event', binding, sequence: 1, event: { type: 'started', sessionRef: 'session-1' } },
  { version: 1, type: 'run.event', binding, sequence: 2, event: { type: 'tool.call', callId: 'call-1', name: 'notes.append', input: {} } },
  { version: 1, type: 'run.event', binding, sequence: 3, event: { type: 'finished', outcome: 'completed', sessionRef: 'session-1' } },
]

describe('protocol version 1', () => {
  it.each(COMMANDS)('reads back the command $type', (message) => {
    expect(decodeCommand(encode(message))).toEqual({ ok: true, message })
  })

  it.each(REPLIES)('reads back the reply $type', (message) => {
    expect(decodeReply(encode(message))).toEqual({ ok: true, message })
  })

  it('accepts no message in the wrong direction', () => {
    for (const message of COMMANDS) expect(decodeReply(encode(message)).ok).toBe(false)
    for (const message of REPLIES) expect(decodeCommand(encode(message)).ok).toBe(false)
  })

  it('names an unsupported version, and the message it refuses', () => {
    expect(decodeCommand(JSON.stringify({ ...cancel, version: 2 }))).toEqual({ ok: false, code: 'unsupported_version', id: 'm-4' })
    expect(decodeReply(JSON.stringify({ ...refused, version: '1' }))).toMatchObject({ ok: false, code: 'unsupported_version' })
  })

  it.each([
    ['text that is not JSON', '{'],
    ['an unknown field, such as a credential', JSON.stringify({ ...cancel, token: 'synthetic' })],
    ['a command to run on the host', JSON.stringify({ ...cancel, type: 'host.exec', command: 'ls' })],
    ['an unknown provider', JSON.stringify({ ...cancel, binding: { ...binding, provider: 'other' } })],
    ['a missing binding field', JSON.stringify({ ...cancel, binding: { ...binding, worktreeId: undefined } })],
    ['a path in place of a worktree ID', JSON.stringify({ ...cancel, binding: { ...binding, worktreeId: '/synthetic/worktree' } })],
    ['a deployed origin', JSON.stringify({ ...cancel, binding: { ...binding, origin: 'https://workshop.example' } })],
    ['a host that only starts like a local one', JSON.stringify({ ...cancel, binding: { ...binding, origin: 'http://localhost.example' } })],
    ['an origin with a path', JSON.stringify({ ...cancel, binding: { ...binding, origin: 'http://localhost:3000/x' } })],
    ['a message over the size limit', encode(cancel) + ' '.repeat(MAX_MESSAGE_LENGTH)],
    ['nesting too deep to check', encode(result).replace('[1,null]', '['.repeat(100_000) + ']'.repeat(100_000))],
  ])('refuses %s', (_, text) => {
    expect(decodeCommand(text)).toMatchObject({ ok: false, code: 'invalid_message' })
  })
})
