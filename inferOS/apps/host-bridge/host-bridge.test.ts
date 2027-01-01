import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { describe, expect, it } from 'vitest'
import { createAccess } from './access.ts'
import { createHostBridge, type HostBridge } from './bridge.ts'
import { binding, createFakeTools, peer, setUp } from './fixture.ts'
import { type Binding, type Command, decodeReply, encode, MAX_EVENTS, type Reply, type ToolResult } from './protocol.ts'
import { runScenario, SCENARIOS } from './scenarios.ts'
import { READY } from './scripted-client.ts'

const append = (callId: string) => ({ call: { callId, name: 'notes.append', input: { text: callId } } })

/** Talks to the bridge directly, to send what the Workshop end never would. */
function rawConnection(bridge: HostBridge, as = peer) {
  const replies: Reply[] = []
  const connection = bridge.connect(as, (text) => {
    const decoded = decodeReply(text)
    if (!decoded.ok) throw new Error(`the bridge sent an invalid reply: ${text}`)
    replies.push(decoded.message)
  })
  return { ...connection, replies, send: (command: Command) => connection.receive(encode(command)) }
}
const startOf = (bound: Binding, id = 'm-1'): Command =>
  ({ version: 1, id, binding: bound, type: 'run.start', prompt: 'Hi', tools: createFakeTools().tools.definitions })

describe('where the bridge exists', () => {
  it.each([undefined, '', 'production', 'staging', 'Development', true])('refuses to be made when the environment is %s', (environment) => {
    expect(() => createHostBridge({ environment, adapters: [], access: createAccess() })).toThrow(/only in local development/)
  })

  it('approves only a Workshop on this machine', () => {
    expect(() => createAccess().approve({ binding: { ...binding, origin: 'https://workshop.example' }, tools: [] })).toThrow()
  })

  it('takes one adapter per provider', () => {
    const { adapter } = setUp().client
    expect(() => createHostBridge({ environment: 'test', adapters: [adapter, adapter], access: createAccess() })).toThrow(/codex/)
  })
})

describe('a run', () => {
  it('streams, calls a permitted tool once and completes', async () => {
    const s = setUp({ scripts: [[{ say: 'One' }, append('call-1'), { say: 'Two' }]] })
    s.join()
    expect(await s.run.result).toEqual({ status: 'finished', outcome: 'completed', sessionRef: 'session-1' })
    expect(s.events).toEqual(['started', 'One', 'tool.call', 'tool.settled', 'Two', 'finished'])
    expect(s.effects).toEqual(['{"text":"call-1"}'])
    expect(s.client.log.results).toEqual([{ status: 'completed', output: { notes: 1 } }])
    expect(s.client.log.interrupts).toBe(0)
  })

  it('gives the client a refusal and lets it carry on', async () => {
    const s = setUp({ scripts: [[{ call: { callId: 'call-1', name: 'notes.delete', input: {} } }, { say: 'Understood' }]] })
    s.join()
    expect(await s.run.result).toMatchObject({ outcome: 'completed' })
    expect(s.client.log.results).toMatchObject([{ status: 'refused' }])
    expect(s.effects).toEqual([])
  })

  it('refuses a tool that was not offered, without asking the Workshop', async () => {
    const s = setUp({ scripts: [[{ call: { callId: 'call-1', name: 'shell', input: { command: 'ls' } } }]] })
    s.join()
    await s.run.result
    expect(s.events).toEqual(['started', 'tool.refused', 'finished'])
    expect(s.client.log.results).toMatchObject([{ status: 'refused' }])
  })

  it('refuses a start that offers more tools than were approved', () => {
    const s = setUp()
    const other = { ...binding, runId: 'run-2' }
    s.access.approve({ binding: other, tools: ['notes.append'] })
    const raw = rawConnection(s.bridge)
    raw.send(startOf(other))
    expect(raw.replies).toMatchObject([{ type: 'request.refused', replyTo: 'm-1', code: 'tool_not_approved' }])
    expect(s.client.log.runs).toEqual([])
  })

  it('stops for a decision, and resumes the session in a newly approved run', async () => {
    const publish = { call: { callId: 'call-1', name: 'notes.publish', input: { text: 'draft' } } }
    const s = setUp({ scripts: [[publish, { say: 'Too early' }], [{ say: 'Published' }]] })
    s.join()
    expect(await s.run.result).toEqual({ status: 'finished', outcome: 'awaiting_decision', sessionRef: 'session-1' })
    expect(s.effects).toEqual([])
    expect(s.events).not.toContain('Too early')
    s.fake.approve()
    const next = { ...binding, runId: 'run-2', sessionRef: 'session-1' }
    s.access.approve({ binding: next, tools: s.toolNames })
    const resumed = s.openRun(next)
    s.join(resumed)
    expect(await resumed.result).toMatchObject({ outcome: 'completed', sessionRef: 'session-1' })
    expect(s.client.log.runs).toMatchObject([{ sessionRef: null }, { sessionRef: 'session-1' }])
    expect(s.effects).toEqual(['{"text":"draft"}'])
  })

  it('reports a tool that broke as failed, without the error text', async () => {
    const tools = { ...createFakeTools().tools, call: async () => { throw new Error('synthetic-secret') } }
    const s = setUp({ tools, scripts: [[append('call-1')]] })
    s.join()
    await s.run.result
    expect(s.client.log.results).toEqual([{ status: 'failed' }])
    expect(JSON.stringify(s.wire)).not.toContain('synthetic-secret')
  })

  it('reports a tool whose answer cannot be sent as failed', async () => {
    const tools = { ...createFakeTools().tools, call: async (): Promise<ToolResult> => ({ status: 'completed', output: 'x'.repeat(2_000_000) }) }
    const s = setUp({ tools, scripts: [[append('call-1')]] })
    s.join()
    await s.run.result
    expect(s.client.log.results).toEqual([{ status: 'failed' }])
  })
})

describe('the client', () => {
  it.each([
    ['provider_missing', { installed: false }],
    ['provider_missing', { status: { availability: 'missing' } }],
    ['signed_out', { status: { availability: 'signed_out' } }],
    ['api_key_billing', { status: { ...READY, authentication: 'api_key' } }],
    ['host_tools_enabled', { status: { ...READY, hostToolsDisabled: false } }],
    ['model_unavailable', { status: { ...READY, models: [{ id: 'another-model', efforts: ['low'] }] } }],
    ['model_unavailable', { status: { ...READY, models: [{ id: 'scripted-model', efforts: ['high'] }] } }],
    ['client_failed', { status: { ...READY, token: 'synthetic-secret' } }],
  ] as const)('stops with %s before anything starts', async (outcome, options) => {
    const s = setUp(options)
    s.join()
    expect(await s.run.result).toEqual({ status: 'finished', outcome, sessionRef: null })
    expect(s.client.log.runs).toEqual([])
    expect(JSON.stringify(s.wire)).not.toContain('synthetic-secret')
  })

  it('is never swapped for the other provider', async () => {
    const s = setUp({ provider: 'claude' })
    s.join()
    expect(await s.run.result).toMatchObject({ outcome: 'provider_missing' })
    expect(s.client.log.runs).toEqual([])
  })

  it.each([
    ['reports a failure', [{ fail: true }]],
    ['ends without completing', [{ end: true }]],
    ['throws', [{ crash: 'synthetic-secret' }]],
    ['sends an event the contract does not have', [{ raw: { type: 'text', text: 'x', token: 'synthetic-secret' } }]],
    ['reuses a call ID for another call', [append('call-1'), { call: { callId: 'call-1', name: 'notes.append', input: { text: 'other' } } }]],
  ] as const)('that %s ends the run as client_failed', async (_, script) => {
    const s = setUp({ scripts: [script] })
    s.join()
    expect(await s.run.result).toMatchObject({ outcome: 'client_failed' })
    expect(JSON.stringify(s.wire)).not.toContain('synthetic-secret')
  })

  it('that repeats a call gets the first answer', async () => {
    const s = setUp({ scripts: [[append('call-1'), append('call-1')]] })
    s.join()
    expect(await s.run.result).toMatchObject({ outcome: 'completed' })
    expect(s.effects).toHaveLength(1)
    expect(s.client.log.results).toHaveLength(2)
  })

  it('is stopped when it never stops talking', async () => {
    const s = setUp({ scripts: [Array.from({ length: MAX_EVENTS + 5 }, () => ({ say: 'x' }))] })
    s.join()
    expect(await s.run.result).toMatchObject({ outcome: 'limit_reached' })
    expect(s.events).toHaveLength(MAX_EVENTS)
  })

  it('can be described without starting it, and only under an approval', async () => {
    const s = setUp()
    const raw = rawConnection(s.bridge)
    raw.send({ version: 1, id: 'm-1', binding, type: 'client.describe' })
    await setImmediate()
    expect(raw.replies).toEqual([{ version: 1, type: 'client.described', replyTo: 'm-1', binding, status: READY }])
    raw.send({ version: 1, id: 'm-2', binding, type: 'client.describe' })
    s.revoke()
    await setImmediate()
    expect(raw.replies[1]).toMatchObject({ type: 'request.refused', replyTo: 'm-2', code: 'permission_revoked' })
  })
})

describe('the binding', () => {
  const changes: Partial<Binding>[] = [
    { origin: 'http://localhost:3001' }, { owner: 'fake-ben' }, { workspace: 'workspace-2' }, { worktreeId: 'worktree-2' },
    { sessionRef: 'session-9' }, { provider: 'claude' }, { model: 'another-model' }, { effort: 'high' }, { effort: null },
  ]
  it.each(changes)('refuses a request that differs in %o', (change) => {
    const s = setUp()
    const raw = rawConnection(s.bridge)
    raw.send(startOf({ ...binding, ...change }))
    expect(raw.replies).toMatchObject([{ type: 'request.refused', code: 'binding_mismatch' }])
    expect(s.client.log.runs).toEqual([])
  })

  it.each([{ owner: 'fake-ben' }, { origin: 'http://localhost:3001' }])('refuses a connection from %o that copies an approved binding', (change) => {
    const s = setUp()
    const raw = rawConnection(s.bridge, { ...peer, ...change })
    raw.send(startOf(binding))
    expect(raw.replies).toMatchObject([{ code: 'binding_mismatch' }])
  })

  it('refuses a run nobody approved', () => {
    const raw = rawConnection(setUp().bridge)
    raw.send(startOf({ ...binding, runId: 'run-9' }))
    expect(raw.replies).toMatchObject([{ code: 'not_approved' }])
  })

  it('goes stale when a newer run is approved for the worktree, and stops the old run', async () => {
    const s = setUp({ scripts: [[{ wait: 'middle' }, { say: 'Late' }]] })
    s.join()
    await s.client.reached('middle')
    s.access.approve({ binding: { ...binding, runId: 'run-2' }, tools: [] })
    expect(await s.run.result).toMatchObject({ outcome: 'superseded' })
    expect(s.client.log.interrupts).toBe(1)
    const raw = rawConnection(s.bridge)
    raw.send({ version: 1, id: 'm-1', binding, type: 'run.attach', afterSequence: 0 })
    expect(raw.replies).toMatchObject([{ code: 'stale_binding' }])
    expect(() => s.access.approve({ binding, tools: [] })).toThrow(/run-1/)
  })

  it('resumes only a session this bridge saw in the same worktree and provider', async () => {
    const s = setUp()
    s.join()
    await s.run.result
    const raw = rawConnection(s.bridge)
    const attempts: Partial<Binding>[] = [{ sessionRef: 'session-9' }, { worktreeId: 'worktree-2' }, { workspace: 'workspace-2' }, { provider: 'claude' }]
    for (const [index, change] of attempts.entries()) {
      const next = { ...binding, runId: `run-${index + 2}`, sessionRef: 'session-1', ...change }
      s.access.approve({ binding: next, tools: s.toolNames })
      raw.send(startOf(next, `m-${index}`))
    }
    expect(raw.replies.map((reply) => reply.type === 'request.refused' && reply.code)).toEqual(attempts.map(() => 'unknown_session'))
    expect(s.client.log.runs).toHaveLength(1)
  })
})

describe('revocation', () => {
  it('stops a stream at once, even when the client keeps talking', async () => {
    const s = setUp({ ignoresInterrupt: true, scripts: [[append('call-1'), { wait: 'middle' }, { say: 'Late' }, append('call-2')]] })
    s.join()
    await s.client.reached('middle')
    s.revoke()
    s.client.release('middle')
    expect(await s.run.result).toMatchObject({ outcome: 'permission_revoked' })
    await setImmediate()
    expect(s.events).toEqual(['started', 'tool.call', 'tool.settled', 'finished'])
    expect(s.effects).toEqual(['{"text":"call-1"}'])
  })

  it('withholds the result of a tool that was already running', async () => {
    const ready = Promise.withResolvers<void>()
    const call = async (): Promise<ToolResult> => {
      await ready.promise
      return { status: 'completed', output: 'private' }
    }
    const s = setUp({ tools: { ...createFakeTools().tools, call }, scripts: [[append('call-1')]] })
    s.join()
    await setImmediate()
    s.revoke()
    ready.resolve()
    await s.run.result
    await setImmediate()
    expect(s.client.log.results).toEqual([expect.objectContaining({ status: 'refused' })])
  })

  it('by the Workshop also stops the run', async () => {
    const s = setUp({ scripts: [[append('call-1'), { wait: 'middle' }, append('call-2'), { say: 'Late' }]] })
    s.join()
    await s.client.reached('middle')
    s.fake.withdraw()
    s.client.release('middle')
    expect(await s.run.result).toMatchObject({ outcome: 'permission_revoked' })
    expect(s.effects).toHaveLength(1)
    expect(s.events).not.toContain('Late')
  })

  it('while the Workshop is away is its answer when it comes back', async () => {
    const s = setUp({ scripts: [[{ wait: 'middle' }]] })
    const link = s.join()
    await s.client.reached('middle')
    link.cut()
    s.revoke()
    s.join()
    expect(await s.run.result).toEqual({ status: 'refused', code: 'permission_revoked' })
  })
})

describe('cancellation', () => {
  it('interrupts the client and stops the stream', async () => {
    const s = setUp({ scripts: [[{ say: 'One' }, { wait: 'middle' }, { say: 'Late' }]] })
    s.join()
    await s.client.reached('middle')
    s.run.cancel()
    expect(await s.run.result).toMatchObject({ outcome: 'cancelled' })
    expect(s.client.log.interrupts).toBe(1)
    expect(s.events).toEqual(['started', 'One', 'finished'])
  })

  it('made while disconnected reaches the host before anything else', async () => {
    const s = setUp({ scripts: [[{ wait: 'middle' }, append('call-1')]] })
    const link = s.join()
    await s.client.reached('middle')
    link.cut()
    s.client.release('middle')
    await setImmediate()
    s.run.cancel()
    expect(await s.run.result).toMatchObject({ outcome: 'cancelled' })
    s.join()
    await setImmediate()
    expect(s.client.log.interrupts).toBe(1)
    expect(s.effects).toEqual([])
  })

  it('settles when the connection drops before the host answers', async () => {
    const s = setUp({ scripts: [[{ wait: 'middle' }]] })
    const link = s.join()
    await s.client.reached('middle')
    s.run.cancel()
    link.cut()
    const unsettled = setImmediate('unsettled')
    expect(await Promise.race([s.run.result, unsettled])).toMatchObject({ outcome: 'cancelled' })
  })

  it('before the first connection starts nothing', async () => {
    const s = setUp()
    s.run.cancel()
    s.join()
    await setImmediate()
    expect(await s.run.result).toMatchObject({ outcome: 'cancelled' })
    expect(s.client.log.runs).toEqual([])
  })

  it('tells the host when the client would not stop', async () => {
    for (const fault of [{ ignoresInterrupt: true }, { interruptFails: true }]) {
      const s = setUp({ ...fault, scripts: [[{ wait: 'middle' }]] })
      s.join()
      await s.client.reached('middle')
      s.run.cancel()
      await s.run.result
      s.hostTimers.elapse()
      await setImmediate()
      expect(s.problems).toEqual([{ runId: 'run-1', code: 'interrupt_failed' }])
    }
  })
})

describe('reconnection', () => {
  it('runs a tool once when its answer was lost', async () => {
    const ready = Promise.withResolvers<void>()
    let calls = 0
    const call = async (): Promise<ToolResult> => {
      calls += 1
      await ready.promise
      return { status: 'completed', output: 1 }
    }
    const s = setUp({ tools: { ...createFakeTools().tools, call }, scripts: [[{ say: 'One' }, append('call-1'), { say: 'Two' }]] })
    const link = s.join()
    await setImmediate()
    expect(calls).toBe(1)
    ready.resolve()
    link.cut()
    await setImmediate()
    s.join()
    expect(await s.run.result).toMatchObject({ outcome: 'completed' })
    expect(calls).toBe(1)
    expect(s.client.log.results).toHaveLength(1)
    expect(s.events).toEqual(['started', 'One', 'tool.call', 'tool.settled', 'Two', 'finished'])
  })

  it('has the same result wherever the connection drops', async () => {
    for (let drop = 0; drop < 12; drop += 1) {
      const s = setUp({ scripts: [[{ say: 'One' }, append('call-1'), { say: 'Two' }, append('call-2')]] })
      const link = s.join()
      while (s.wire.filter(({ lost }) => !lost).length < drop) await Promise.resolve()
      link.cut()
      await setImmediate()
      s.join()
      expect(await s.run.result).toMatchObject({ outcome: 'completed' })
      expect(s.events).toEqual(['started', 'One', 'tool.call', 'tool.settled', 'Two', 'tool.call', 'tool.settled', 'finished'])
      expect(s.effects).toEqual(['{"text":"call-1"}', '{"text":"call-2"}'])
      expect(s.client.log.runs).toHaveLength(1)
    }
  })

  it('moves a run to the newest connection, whenever the old one closes', async () => {
    const s = setUp({ scripts: [[{ wait: 'middle' }, { say: 'Two' }]] })
    const old = rawConnection(s.bridge)
    old.send(startOf(binding))
    await s.client.reached('middle')
    const fresh = rawConnection(s.bridge)
    fresh.send({ version: 1, id: 'm-2', binding, type: 'run.attach', afterSequence: 1 })
    old.close()
    expect(s.hostTimers.waiting()).toBe(0)
    s.client.release('middle')
    await setImmediate()
    expect(old.replies).toHaveLength(1)
    expect(fresh.replies.map((reply) => reply.type === 'run.event' && reply.sequence)).toEqual([2, 3])
  })

  it('stops the run on both sides when nobody comes back in time', async () => {
    const s = setUp({ scripts: [[{ wait: 'middle' }, { say: 'Late' }]] })
    const link = s.join()
    await s.client.reached('middle')
    link.cut()
    expect(s.client.log.interrupts).toBe(0)
    s.hostTimers.elapse()
    s.workshopTimers.elapse()
    expect(await s.run.result).toMatchObject({ outcome: 'disconnected' })
    expect(s.client.log.interrupts).toBe(1)
  })

  it('does not start a second run for a repeated start', async () => {
    const s = setUp()
    const raw = rawConnection(s.bridge)
    raw.send(startOf(binding))
    raw.send(startOf(binding))
    raw.send(startOf(binding, 'm-2'))
    await setImmediate()
    expect(s.client.log.runs).toHaveLength(1)
    expect(raw.replies.filter((reply) => reply.type === 'request.refused')).toMatchObject([{ replyTo: 'm-2', code: 'run_exists' }])
  })

  it('refuses an answer to a call nobody made, and a run that never started', async () => {
    const s = setUp({ scripts: [[{ wait: 'middle' }]] })
    const raw = rawConnection(s.bridge)
    raw.send({ version: 1, id: 'm-0', binding, type: 'run.cancel' })
    raw.send(startOf(binding))
    await s.client.reached('middle')
    raw.send({ version: 1, id: 'm-2', binding, type: 'tool.result', callId: 'call-9', result: { status: 'completed', output: null } })
    expect(raw.replies).toMatchObject([{ code: 'no_such_run' }, { type: 'run.event' }, { code: 'unknown_call' }])
  })
})

describe('the Workshop end', () => {
  it.each([
    ['an event for another run', { binding: { ...binding, runId: 'run-9' } }],
    ['a message it cannot read', { version: 2 }],
  ])('stops on %s', async (_, change) => {
    const s = setUp({ scripts: [[{ wait: 'middle' }]] })
    s.join()
    await s.client.reached('middle')
    s.run.receive(JSON.stringify({ version: 1, type: 'run.event', binding, sequence: 2, event: { type: 'text', text: 'Forged' }, ...change }))
    expect(await s.run.result).toMatchObject({ outcome: 'protocol_error' })
    expect(s.events).not.toContain('Forged')
    await setImmediate()
    expect(s.client.log.interrupts).toBe(1)
  })

  it('runs a call once even if the host numbers it again', async () => {
    const s = setUp({ scripts: [[append('call-1'), { wait: 'middle' }]] })
    s.join()
    await s.client.reached('middle')
    await setImmediate()
    s.run.receive(JSON.stringify({
      version: 1, type: 'run.event', binding, sequence: 4, event: { type: 'tool.call', callId: 'call-1', name: 'notes.append', input: {} },
    }))
    await setImmediate()
    expect(s.effects).toHaveLength(1)
  })

  it('asks again when an event is missing, and runs nothing out of order', async () => {
    const s = setUp({ scripts: [[{ wait: 'middle' }]] })
    s.join()
    await s.client.reached('middle')
    await setImmediate()
    s.run.receive(JSON.stringify({
      version: 1, type: 'run.event', binding, sequence: 9, event: { type: 'tool.call', callId: 'call-9', name: 'notes.append', input: {} },
    }))
    await setImmediate()
    expect(s.effects).toEqual([])
    expect(s.wire.at(-1)?.text).toContain('run.attach')
  })
})

it('closing the bridge stops every run and every later connection', async () => {
  const s = setUp({ scripts: [[{ wait: 'middle' }]] })
  s.join()
  await s.client.reached('middle')
  s.bridge.close()
  expect(await s.run.result).toMatchObject({ outcome: 'host_stopped' })
  expect(() => s.bridge.connect(peer, () => {})).toThrow(/closed/)
})

describe('the demos', () => {
  it.each(SCENARIOS)('%s behaves as documented', async (name) => {
    const { lines, problems } = await runScenario(name)
    expect(problems).toEqual([])
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.join('\n')).not.toContain('A synthetic request')
  })

  it('exit with 2 for a demo that does not exist', () => {
    const { status } = spawnSync(process.execPath, [join(import.meta.dirname, 'cli.ts'), 'nothing'], { encoding: 'utf8' })
    expect(status).toBe(2)
  })
})
