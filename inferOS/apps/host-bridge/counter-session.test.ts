import { setImmediate } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClientStopped } from '../../infra/host-clients/channel.ts'
import { type Action, type Counter, twoTurns } from '../../infra/host-clients/counter.ts'
import { createHostBridge, type HostBridge } from './bridge.ts'
import { type CounterSessionOptions, openCounterSession } from './counter-session.ts'
import { type Command, decodeCommand, decodeReply, encode, type Reply } from './protocol.ts'

// The real bridge, watched so that a test can reach the one a session made.
vi.mock(import('./bridge.ts'), { spy: true })
const bridges: HostBridge[] = []
const toHost: string[] = []
const toWorkshop: string[] = []

/** Records what crosses a real bridge. `copies` is how often each message arrives. `asking` runs just before a tool call does. */
function listen(bridge: HostBridge, copies: number, asking: (pass: (text: string) => void, text: string) => void) {
  const { connect } = bridge
  const pass = (text: string, receive: (text: string) => void) => {
    for (let copy = 0; copy < copies; copy += 1) receive(text)
  }
  bridges.push({ ...bridge })
  bridge.connect = (peer, send) => {
    const host = connect(peer, (text) => {
      toWorkshop.push(text)
      if (text.includes('"type":"tool.call"')) asking(send, text)
      pass(text, send)
    })
    return {
      close: host.close,
      receive(text) {
        toHost.push(text)
        pass(text, host.receive)
      },
    }
  }
}

beforeEach(() => {
  vi.stubEnv('WORKSHOP_ENVIRONMENT', 'test')
  for (const seen of [bridges, toHost, toWorkshop]) seen.length = 0
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

const DESIGNS: Record<Action, Counter> = {
  create: { title: 'Synthetic counter', label: 'Add one', increment: 1, color: 'blue' },
  edit: { title: 'Synthetic counter', label: 'Add two', increment: 2, color: 'green' },
}
const where = { origin: 'http://localhost:3000', owner: 'fake-ada', worktreeId: 'worktree-1', workspace: 'workspace-1', runId: 'run-1' }

interface Script {
  reply?: (action: Action) => Promise<string>
  commit?: CounterSessionOptions['commit']
  options?: Partial<CounterSessionOptions>
  copies?: number
  asking?: Parameters<typeof listen>[2]
}

/** The real two-turn limit with scripted replies, and a Gadget that only records what was applied. */
function open({ reply = async (action) => JSON.stringify(DESIGNS[action]), commit = async () => {}, options = {}, copies = 1, asking = () => {} }: Script = {}) {
  const prompts: Action[] = []
  const commits: [Action, Counter][] = []
  const phases: string[] = []
  const closed = vi.fn()
  const selected = { client: 'claude', model: 'scripted-model', resolved: 'scripted-model', effort: 'low' } as const
  const turn = twoTurns(selected, async (action) => {
    prompts.push(action)
    return reply(action)
  }, closed)
  const session = openCounterSession({
    ...where, turn,
    async commit(action, design) {
      commits.push([action, design])
      await commit(action, design)
    },
    update: (phase) => void phases.push(phase),
    ...options,
  })
  const made = vi.mocked(createHostBridge).mock.results.at(-1)
  if (made?.type !== 'return') throw new Error('the session made no bridge')
  listen(made.value, copies, asking)
  return { session, turn, prompts, commits, phases, closed }
}

/** A step that holds until the test lets it go. */
function createGate() {
  const reached = Promise.withResolvers<void>()
  const released = Promise.withResolvers<void>()
  return {
    reached: reached.promise, release: () => released.resolve(),
    async pass() {
      reached.resolve()
      await released.promise
    },
  }
}
const holdReply = (gate: ReturnType<typeof createGate>) => async (action: Action) => {
  await gate.pass()
  return JSON.stringify(DESIGNS[action])
}

const sent = () => toHost.map((text) => decodeCommand(text)).filter((decoded) => decoded.ok).map(({ message }) => message)
const startsSent = () => sent().filter((message) => message.type === 'run.start')
const eventsSent = () => toWorkshop.map((text) => decodeReply(text)).filter((decoded) => decoded.ok)
  .map(({ message }) => message).filter((message) => message.type === 'run.event').map(({ event }) => event)

describe('a counter session', () => {
  it('creates, then edits by resuming the same client session', async () => {
    const s = open()
    expect(await s.session.perform('create')).toEqual(DESIGNS.create)
    expect(await s.session.perform('edit')).toEqual(DESIGNS.edit)
    expect(s.commits).toEqual([['create', DESIGNS.create], ['edit', DESIGNS.edit]])
    const [create, edit] = startsSent()
    expect(create?.binding).toMatchObject({ runId: 'run-1', sessionRef: null, provider: 'claude', model: 'scripted-model', effort: 'low' })
    expect(edit?.binding).toMatchObject({ runId: 'run-1.edit', provider: 'claude', model: 'scripted-model', effort: 'low' })
    expect(eventsSent()).toContainEqual({ type: 'started', sessionRef: edit?.binding.sessionRef })
    expect(s.closed).toHaveBeenCalledTimes(1)
  })

  it('offers the client one tool and nothing else', async () => {
    await open().session.perform('create')
    expect(startsSent()[0]?.tools.map(({ name }) => name)).toEqual(['counter.apply'])
  })

  it('says ready only once the change is applied', async () => {
    const gate = createGate()
    const s = open({ commit: gate.pass })
    const created = s.session.perform('create')
    await gate.reached
    expect(s.phases).toEqual(['validating'])
    gate.release()
    await created
    expect(s.phases).toEqual(['validating', 'ready'])
  })

  it('keeps a change when the display breaks', async () => {
    const s = open({ options: { update: () => { throw new Error('synthetic') } } })
    expect(await s.session.perform('create')).toEqual(DESIGNS.create)
  })

  it.each([undefined, 'production'])('cannot be opened when the environment is %s', (environment) => {
    vi.stubEnv('WORKSHOP_ENVIRONMENT', environment)
    expect(() => open()).toThrow(/only in local development/)
  })

  it.each([{ origin: 'https://workshop.example' }, { owner: '../fake' }, { runId: 'r'.repeat(125) }])('cannot be opened with %o', (options) => {
    expect(() => open({ options })).toThrow()
  })

  it('never starts a turn on another model than the one approved', async () => {
    const s = open()
    Object.assign(s.turn, { selected: { ...s.turn.selected, model: 'another-model' } })
    await expect(s.session.perform('create')).rejects.toThrow(/^model_unavailable: .*Nothing was changed\.$/)
    expect(s.prompts).toEqual([])
  })
})

describe('one commit for each intention', () => {
  it('answers a repeated action from the first one, during and after the turn', async () => {
    const s = open()
    const both = await Promise.all([s.session.perform('create'), s.session.perform('create')])
    expect([...both, await s.session.perform('create')]).toEqual([DESIGNS.create, DESIGNS.create, DESIGNS.create])
    expect(s.prompts).toEqual(['create'])
    expect(s.commits).toHaveLength(1)
  })

  it('applies each change once when every message arrives twice', async () => {
    const s = open({ copies: 2 })
    await s.session.perform('create')
    await s.session.perform('edit')
    expect(s.commits.map(([action]) => action)).toEqual(['create', 'edit'])
    expect(s.prompts).toEqual(['create', 'edit'])
  })

  it('applies one design even if the host asks again under another call ID', async () => {
    const s = open({ asking: (send, text) => {
      const decoded = decodeReply(text)
      if (!decoded.ok || decoded.message.type !== 'run.event' || decoded.message.event.type !== 'tool.call') return
      const { message } = decoded
      send(text)
      send(encode({ ...message, sequence: message.sequence + 1, event: { ...decoded.message.event, callId: 'again' } }))
    } })
    await s.session.perform('create').catch(() => {})
    await setImmediate()
    expect(sent().filter((message) => message.type === 'tool.result').map(({ callId, result }) => [callId, result.status]))
      .toContainEqual(['again', 'refused'])
    expect(s.commits).toHaveLength(1)
  })

  it('refuses to edit before creating or during it, and can still edit afterwards', async () => {
    const gate = createGate()
    const s = open({ commit: gate.pass })
    await expect(s.session.perform('edit')).rejects.toThrow(/^unknown_session/)
    const created = s.session.perform('create')
    await gate.reached
    await expect(s.session.perform('edit')).rejects.toThrow(/^busy/)
    gate.release()
    await created
    expect(await s.session.perform('edit')).toEqual(DESIGNS.edit)
  })

  it('refuses old or altered requests sent to the bridge again', async () => {
    const s = open()
    await s.session.perform('create')
    await s.session.perform('edit')
    const edit = startsSent()[1]
    if (!edit) throw new Error('the edit was never sent')
    const replies: Reply[] = []
    const ask = (peer: { origin: string; owner: string }, command: Command) => {
      // The real bridge, reached past the session.
      bridges[0]?.connect(peer, (text) => {
        const decoded = decodeReply(text)
        if (decoded.ok) replies.push(decoded.message)
      }).receive(encode(command))
    }
    ask(where, edit)
    ask(where, { ...edit, binding: { ...edit.binding, sessionRef: 'counter-other' } })
    ask({ ...where, owner: 'fake-ben' }, edit)
    await setImmediate()
    expect(replies).toMatchObject([{ code: 'permission_revoked' }, { code: 'binding_mismatch' }, { code: 'binding_mismatch' }])
    expect(s.commits).toHaveLength(2)
  })

  it('keeps two sessions apart', async () => {
    const gate = createGate()
    const first = open({ reply: holdReply(gate) })
    const second = open({ options: { worktreeId: 'worktree-2', owner: 'fake-ben' } })
    const stopped = expect(first.session.perform('create')).rejects.toThrow(/^permission_revoked/)
    await gate.reached
    first.session.revoke()
    await stopped
    await second.session.perform('create')
    await second.session.perform('edit')
    expect([first.commits.length, second.commits.length]).toEqual([0, 2])
    const [one, two] = eventsSent().filter((event) => event.type === 'started')
    expect(one?.sessionRef).not.toBe(two?.sessionRef)
  })
})

describe('ending a session', () => {
  const endings = [['stop', 'cancelled'], ['revoke', 'permission_revoked'], ['close', 'host_stopped']] as const

  it.each(endings)('%s before a turn starts nothing', async (end, code) => {
    const s = open()
    s.session[end]()
    await expect(s.session.perform('create')).rejects.toThrow(new RegExp(`^${code}: `))
    expect([s.prompts, s.commits, toHost]).toEqual([[], [], []])
    expect(s.closed).toHaveBeenCalledTimes(1)
  })

  it.each(endings)('%s right after asking never reaches the client', async (end, code) => {
    const s = open()
    const created = s.session.perform('create')
    s.session[end]()
    await expect(created).rejects.toThrow(new RegExp(`^${code}: .*Nothing was changed\\.$`))
    await setImmediate()
    expect([s.prompts, s.commits]).toEqual([[], []])
  })

  it.each(endings.flatMap(([end, code]) => [[end, code, 'connected'], [end, code, 'disconnected']] as const))(
    '%s while the client designs gives %s and no change, %s', async (end, code, state) => {
      const gate = createGate()
      const s = open({ reply: holdReply(gate) })
      const stopped = expect(s.session.perform('create')).rejects.toThrow(new RegExp(`^${code}: .*Nothing was changed\\.$`))
      await gate.reached
      if (state === 'disconnected') s.session.disconnect()
      s.session[end]()
      await stopped
      gate.release()
      s.session.reconnect()
      await setImmediate()
      await expect(s.session.perform('edit')).rejects.toThrow(new RegExp(`^${code}: `))
      expect(s.commits).toEqual([])
      expect(s.closed).toHaveBeenCalledTimes(1)
    })

  it('revoke stops a design that is already on its way to the Workshop', async () => {
    const s = open({ asking: () => queueMicrotask(() => s.session.revoke()) })
    await expect(s.session.perform('create')).rejects.toThrow(/^permission_revoked: .*Nothing was changed\.$/)
    await setImmediate()
    expect(eventsSent().map(({ type }) => type)).toEqual(['started', 'tool.call', 'finished'])
    expect(s.commits).toEqual([])
  })

  it('revoke during the change says that it may still be applied', async () => {
    const gate = createGate()
    const s = open({ commit: gate.pass })
    const stopped = expect(s.session.perform('create')).rejects.toThrow(/^permission_revoked: .*may still be applied/)
    await gate.reached
    s.session.revoke()
    await stopped
    gate.release()
    await setImmediate()
    expect(s.commits).toHaveLength(1)
  })

  it('revoke between the turns leaves the created counter alone', async () => {
    const s = open()
    await s.session.perform('create')
    s.session.revoke()
    await expect(s.session.perform('edit')).rejects.toThrow(/^permission_revoked/)
    expect(await s.session.perform('create')).toEqual(DESIGNS.create)
    expect(s.commits).toHaveLength(1)
  })
})

describe('losing the connection', () => {
  it('finishes after a reconnection while the client designs', async () => {
    const gate = createGate()
    const s = open({ reply: holdReply(gate) })
    const created = s.session.perform('create')
    await gate.reached
    s.session.disconnect()
    gate.release()
    await setImmediate()
    expect(s.commits).toEqual([])
    s.session.reconnect()
    expect(await created).toEqual(DESIGNS.create)
    expect([s.prompts, s.commits.length]).toEqual([['create'], 1])
  })

  it('applies nothing from a message that was lost, until it is sent again', async () => {
    let cuts = 0
    const s = open({ asking: () => {
      if (cuts++ === 0) queueMicrotask(() => s.session.disconnect())
    } })
    const created = s.session.perform('create')
    await setImmediate()
    expect([cuts, s.commits]).toEqual([1, []])
    s.session.reconnect()
    expect(await created).toEqual(DESIGNS.create)
    expect(s.commits).toHaveLength(1)
  })

  it('does not repeat a change whose answer was lost', async () => {
    const gate = createGate()
    const s = open({ commit: gate.pass })
    const created = s.session.perform('create')
    await gate.reached
    s.session.disconnect()
    gate.release()
    await setImmediate()
    s.session.reconnect()
    expect(await created).toEqual(DESIGNS.create)
    expect(s.commits).toHaveLength(1)
    // Once before the cut, and once more because the host still had no answer.
    expect(eventsSent().filter((event) => event.type === 'tool.call')).toHaveLength(2)
  })

  it('gives up after 30 seconds and leaves no timer behind', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const gate = createGate()
    const s = open({ reply: holdReply(gate) })
    const stopped = expect(s.session.perform('create')).rejects.toThrow(/^disconnected: .*Nothing was changed\.$/)
    await gate.reached
    s.session.disconnect()
    vi.advanceTimersByTime(30_000)
    await stopped
    gate.release()
    s.session.reconnect()
    await setImmediate()
    expect([s.commits, s.closed.mock.calls.length, vi.getTimerCount()]).toEqual([[], 1, 0])
  })

  it('leaves no timer behind when it is closed while disconnected', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const gate = createGate()
    const s = open({ reply: holdReply(gate) })
    const stopped = expect(s.session.perform('create')).rejects.toThrow(/^host_stopped/)
    await gate.reached
    s.session.disconnect()
    s.session.close()
    await stopped
    gate.release()
    await setImmediate()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('starts nothing while disconnected, and the same action works after it', async () => {
    const s = open()
    s.session.disconnect()
    await expect(s.session.perform('create')).rejects.toThrow(/^disconnected: Reconnect first/)
    s.session.reconnect()
    expect(await s.session.perform('create')).toEqual(DESIGNS.create)
  })
})

describe('a turn that fails', () => {
  it('reports a denied write once, without its text, and does not try again', async () => {
    const s = open({ commit: async () => { throw new Error('synthetic-secret') } })
    const failure = /^write_failed: The Workshop did not confirm the change\. Check the Gadget before you start a new session\.$/
    await expect(s.session.perform('create')).rejects.toThrow(failure)
    await expect(s.session.perform('create')).rejects.toThrow(failure)
    await expect(s.session.perform('edit')).rejects.toThrow(/^write_failed/)
    expect([s.prompts, s.commits.length, s.closed.mock.calls.length]).toEqual([['create'], 1, 1])
    expect(JSON.stringify([toHost, toWorkshop])).not.toContain('synthetic-secret')
  })

  const failures: [string, () => Promise<string>, RegExp][] = [
    ['an error with private text', async () => { throw new Error('synthetic-secret') }, /^client_failed: The client stopped unexpectedly/],
    ['a reply that is not a design', async () => 'synthetic-secret', /^client_failed: unexpected reply\. Nothing was changed\.$/],
    ['a known reason', async () => { throw new ClientStopped('check plan limits') }, /^client_failed: check plan limits\. Nothing was changed\.$/],
  ]
  it.each(failures)('on %s changes nothing and repeats nothing private', async (_, reply, message) => {
    const s = open({ reply })
    const error: unknown = await s.session.perform('create').catch((caught: unknown) => caught)
    expect(error).toHaveProperty('message', expect.stringMatching(message))
    expect(error).not.toHaveProperty('cause')
    expect(String(error) + JSON.stringify([toHost, toWorkshop])).not.toContain('synthetic-secret')
    expect(s.commits).toEqual([])
  })

  it.each([
    ['the wrong increment', DESIGNS.edit], ['an extra field', { ...DESIGNS.create, script: 'synthetic' }],
  ])('has a design with %s refused by the Workshop itself', async (_, design) => {
    const s = open()
    Object.assign(s.turn, { run: async () => design })
    await expect(s.session.perform('create')).rejects.toThrow(/^client_failed: .*Nothing was changed\.$/)
    expect(eventsSent()).toContainEqual({ type: 'tool.settled', callId: 'apply', status: 'refused' })
    expect(s.commits).toEqual([])
  })
})
