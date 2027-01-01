import { describe, expect, it } from 'vitest'
import { type Channel, childEnvironment } from './channel.ts'
import { readAnswer } from './answers.ts'
import { parseCounter, pin, twoTurns } from './counter.ts'

function sequence(...items: unknown[]): Channel {
  return {
    read() {
      if (!items.length) throw new Error('unexpected read')
      return Promise.resolve(items.shift())
    },
    write() { throw new Error('unexpected write') },
    close() {},
  }
}

const first = { title: 'My counter', label: 'Add one', color: 'green', increment: 1 }
const second = { ...first, label: 'Add two', increment: 2 }
const selected = { client: 'claude', model: 'small', resolved: 'fixture', effort: 'low' } as const

describe('local product actions', () => {
  it('passes a fixed child environment without inherited billing or service settings', () => {
    const env = childEnvironment('/scratch', { HOME: '/example', USER: 'tester', PATH: '/tools', API_KEY: 'fake', ACCOUNT: 'fake' })
    expect(Object.keys(env).toSorted()).toEqual(['HOME', 'LANG', 'NO_COLOR', 'PATH', 'TMPDIR', 'USER'])
    expect(env.TMPDIR).toBe('/scratch')
    expect(env.HOME).toBe('/example')
  })
  it('selects the exact reported alias and refuses a known quota stop', () => {
    const offer = { choices: [{ id: 'small', resolved: 'fixture', efforts: ['low'] }], exhausted: null, paidExtras: 'unknown' } as const
    expect(pin(offer, selected)).toEqual(selected)
    expect(() => pin({ ...offer, exhausted: true }, selected)).toThrow('check plan limits')
    expect(() => pin({ ...offer, choices: [] }, selected)).toThrow('selection unavailable')
  })
  it('permits one creation then one visible behavior change and no other actions', async () => {
    let stops = 0
    const events: string[] = []
    const turn = twoTurns(selected, action => Promise.resolve(JSON.stringify(action === 'create' ? first : second)), () => { stops++ })
    const collect = (phase: string) => events.push(phase)
    await expect(turn.run('edit', collect)).rejects.toThrow('unsupported request')
    expect(await turn.run('create', collect)).toEqual(first)
    await expect(turn.run('create', collect)).rejects.toThrow('unsupported request')
    expect(await turn.run('edit', collect)).toEqual(second)
    await expect(turn.run('edit', collect)).rejects.toThrow('unsupported request')
    expect(events).toEqual(['validating', 'ready', 'validating', 'ready'])
    expect(stops).toBe(1)
  })
  it.each([
    'bad', JSON.stringify({ ...first, path: 'unexpected' }), JSON.stringify({ ...first, label: '<button>' }),
    JSON.stringify({ ...first, increment: 3 }), JSON.stringify(second), 'x'.repeat(600),
  ])('refuses unsupported content without echoing it', value => {
    expect(() => parseCounter('create', value)).toThrow('unexpected reply')
  })
  it('closes after an interruption and does not automatically replay it', async () => {
    let calls = 0
    const turn = twoTurns(selected, async () => { calls++; throw new Error('cancelled') }, () => {})
    await expect(turn.run('create', () => {})).rejects.toThrow('cancelled')
    await expect(turn.run('create', () => {})).rejects.toThrow('unsupported request')
    expect(calls).toBe(1)
  })
  it('ignores a response that arrives after cancellation', async () => {
    const turn = twoTurns(selected, () => Promise.resolve(JSON.stringify(first)), () => {})
    const pending = turn.run('create', () => {})
    turn.close()
    await expect(pending).rejects.toThrow('client stopped')
    await expect(turn.run('edit', () => {})).rejects.toThrow('unsupported request')
  })
})

describe('the Codex stdio boundary', () => {
  const source = { client: 'codex', session: 'a', turn: 'event' } as const
  const completed = { method: 'turn/completed', params: { threadId: 'a', turn: { id: 'event', status: 'completed' } } }
  const reply = { method: 'item/completed', params: { threadId: 'a', turnId: 'event', item: { type: 'agentMessage', text: 'done' } } }
  it('waits for completion of the specified turn', async () => {
    expect(await readAnswer(sequence(reply, completed), source)).toEqual({ session: 'a', text: 'done' })
  })
  it.each([
    { type: 'assistant' }, { method: 'turn/completed', params: { ...completed.params, threadId: 'other' } },
    { method: 'model/rerouted' }, { method: 'account/updated' }, { method: 'error' },
    { method: 'item/started', params: { ...reply.params, item: { type: 'commandExecution' } } },
    { id: 42, method: 'item/tool/call' }, { ...reply, params: { ...reply.params, threadId: 'other' } },
    { ...reply, params: { ...reply.params, turnId: 'later' } }, reply,
  ])('requires one answer without extra authority or a change of session', async invalid => {
    await expect(readAnswer(sequence(invalid, reply, completed), source)).rejects.toThrow()
  })
})

describe('the Claude control stream', () => {
  const source = { client: 'claude', session: undefined, resolved: 'fixture' } as const
  const init = { type: 'system', subtype: 'init', model: 'fixture', tools: [], mcp_servers: [],
    session_id: 'only', permissionMode: 'dontAsk' }
  const message = { type: 'assistant', session_id: 'only', message: { model: 'fixture', content: [{ type: 'text' }] } }
  const result = { type: 'result', subtype: 'success', is_error: false, session_id: 'only', result: 'ok', permission_denials: [] }
  it('checks both messages against the effective model and session', async () => {
    expect(await readAnswer(sequence(init, message, result), source)).toEqual({ session: 'only', text: 'ok' })
    expect(await readAnswer(sequence(message, result), { ...source, session: 'only' })).toEqual({ session: 'only', text: 'ok' })
  })
  it.each([
    { ...init, tools: ['host'] }, { ...init, mcp_servers: ['other'] }, { ...init, model: 'changed' },
    { ...init, permissionMode: 'bypassPermissions' }, { type: 'control_request' },
  ])('refuses tools, unsafe mode and model change', async invalid => {
    await expect(readAnswer(sequence(invalid, message, result), source)).rejects.toThrow()
  })
  it('rejects mixed wire formats even after a valid start', async () => {
    const mixed = { ...message, method: 'item/started' }
    await expect(readAnswer(sequence(init, mixed, result), source)).rejects.toThrow()
  })
  it('requires a matching answer before the success event', async () => {
    await expect(readAnswer(sequence(init, result), source)).rejects.toThrow('client mismatch')
    await expect(readAnswer(sequence(init, message, result), { ...source, session: 'different' })).rejects.toThrow('client mismatch')
  })
})
