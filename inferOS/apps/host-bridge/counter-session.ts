/**
 * One synthetic counter, created and then edited through the host bridge by the client the person picked. Both
 * ends are the real ones and share this process, so messages cross in memory and no port is opened.
 */
import { randomUUID } from 'node:crypto'
import { ClientStopped } from '../../infra/host-clients/channel.ts'
import { type Action, type Counter, counterRequest, parseCounter, type ProductTurn, type Update } from '../../infra/host-clients/counter.ts'
import { createAccess, type Peer } from './access.ts'
import type { ClientEvent, ClientRequest, ClientRun, HostClientAdapter } from './adapter.ts'
import { afterTimeout, createHostBridge, type HostBridge, type Schedule } from './bridge.ts'
import { type Binding, bindingSchema, OUTCOMES, REFUSALS, type ToolCall, type ToolDefinition, type ToolResult } from './protocol.ts'
import { createWorkshopRun, type RunResult, type WorkshopRun } from './workshop-run.ts'

export interface CounterSessionOptions {
  origin: string
  owner: string
  worktreeId: string
  workspace: string
  /** Names the create turn. The edit turn adds `.edit`, because the bridge uses a run ID once. */
  runId: string
  turn: ProductTurn
  /** Applies the design to the real Gadget. Called at most once for each action. */
  commit: (action: Action, design: Counter) => Promise<void>
  /** `ready` is held back until the change is applied. */
  update: Update
}

const APPLY: ToolDefinition = {
  name: 'counter.apply',
  description: 'Apply the proposed design to the synthetic counter of this run',
  inputSchema: {
    type: 'object', required: ['title', 'label', 'increment', 'color'], additionalProperties: false,
    properties: {
      title: { type: 'string' }, label: { type: 'string' },
      increment: { enum: [1, 2] }, color: { enum: ['blue', 'green', 'purple'] },
    },
  },
}

/** What is known about the change when a turn fails. */
const CHANGE = {
  none: 'Nothing was changed.',
  sent: 'The change was sent and may still be applied. Check the Gadget.',
  rejected: 'Check the Gadget before you start a new session.',
  applied: 'The change was already applied.',
} as const

type Code = keyof typeof OUTCOMES | keyof typeof REFUSALS
const explain = (code: Code) => `${code}: ${{ ...REFUSALS, ...OUTCOMES }[code]}`

interface DesignStep {
  action: Action
  sessionRef: string
  callTool: ClientRequest['callTool']
}

/** One picked turn, as a client run: design the counter, then ask the Workshop to apply it. */
function playTurn({ action, sessionRef, callTool }: DesignStep, design: (action: Action) => Promise<Counter>, stop: () => void): ClientRun {
  let working: Promise<unknown> = Promise.resolve()
  async function* play(): AsyncGenerator<ClientEvent> {
    yield { type: 'session', sessionRef }
    const designing = design(action)
    working = designing.catch(() => {})
    const { status } = await callTool({ callId: 'apply', name: APPLY.name, input: await designing })
    yield { type: status === 'completed' ? 'completed' : 'failed' }
  }
  return {
    events: play(),
    async interrupt() {
      stop()
      await working
    },
  }
}

/**
 * The transport. It carries one run at a time between the two ends, in order and as text. Messages in flight
 * when the connection drops are lost, as they would be on a socket.
 */
class MemoryLink {
  online = true
  #run: WorkshopRun | undefined
  #hangUp = () => {}
  readonly #bridge: HostBridge
  readonly #peer: Peer

  constructor(bridge: HostBridge, peer: Peer) {
    this.#bridge = bridge
    this.#peer = peer
  }

  carry(run: WorkshopRun) {
    this.#run = run
    this.#dial()
  }

  drop() {
    if (!this.online) return
    this.online = false
    this.#hangUp()
  }

  restore() {
    if (this.online) return
    this.online = true
    this.#dial()
  }

  /** The run is over, so nothing more about it is delivered. */
  release() {
    if (this.online) this.#hangUp()
    this.#run = undefined
  }

  #dial() {
    const run = this.#run
    if (!run) return
    const call = new AbortController()
    const post = (receive: (text: string) => void, text: string) => queueMicrotask(() => {
      if (!call.signal.aborted) receive(text)
    })
    const host = this.#bridge.connect(this.#peer, (text) => post(run.receive, text))
    this.#hangUp = () => {
      call.abort()
      host.close()
      run.disconnected()
    }
    run.connected((text) => post(host.receive, text))
  }
}

/**
 * Approves only this counter's two turns, and each only while it runs. Any failure ends the session, so a turn
 * is never repeated. Throws unless WORKSHOP_ENVIRONMENT is `development` or `test`.
 */
export function openCounterSession({ origin, owner, worktreeId, workspace, runId, turn, commit, update }: CounterSessionOptions) {
  const { client: provider, model, effort } = turn.selected
  const peer: Peer = { origin, owner }
  const bind = (action: Action, sessionRef: string | null): Binding => bindingSchema.parse({
    ...peer, worktreeId, workspace, provider, model, effort, sessionRef, runId: action === 'create' ? runId : `${runId}.edit`,
  })
  bind('edit', null) // Fails now if either run could not be approved later.

  let ended: string | undefined
  let problem: string | undefined
  let sessionRef: string | null = null
  let active: { run: WorkshopRun; withdraw: () => void } | undefined
  let turnClosed = false
  const turns = new Map<Action, Promise<Counter>>()

  const closeTurn = () => {
    if (turnClosed) return
    turnClosed = true
    turn.close()
  }
  const show: Update = (phase) => {
    if (ended) return
    try {
      update(phase)
    } catch { /* A broken display must not decide whether a change happened. */ }
  }
  const access = createAccess()
  const design = async (action: Action): Promise<Counter> => {
    try {
      return await turn.run(action, (phase) => {
        if (phase !== 'ready') show(phase)
      })
    } catch (error) {
      // These messages are a fixed list. Any other error can hold private text.
      if (error instanceof ClientStopped) problem = error.message
      throw error
    }
  }
  const adapter: HostClientAdapter = {
    provider,
    // The catalog that made the turn proved the subscription and switched host tools off. Nothing is probed again here.
    describe: async () => ({
      availability: 'available', authentication: 'subscription', hostToolsDisabled: true,
      models: [{ id: turn.selected.model, efforts: [turn.selected.effort] }],
    }),
    start: ({ callTool }) => playTurn({ action: 'create', sessionRef: `counter-${randomUUID()}`, callTool }, design, closeTurn),
    resume: (resumed, { callTool }) => playTurn({ action: 'edit', sessionRef: resumed, callTool }, design, closeTurn),
  }
  const bridge = createHostBridge({ environment: process.env['WORKSHOP_ENVIRONMENT'], adapters: [adapter], access })
  const link = new MemoryLink(bridge, peer)

  /** The first reason stands. `tell` lets the host stop the run. Without a connection the Workshop settles it alone. */
  const end = (code: Code, tell: () => void) => {
    if (ended) return
    ended = explain(code)
    tell()
    if (!link.online) active?.run.cancel()
    closeTurn()
  }

  const perform = async (action: Action): Promise<Counter> => {
    const binding = bind(action, sessionRef)
    let change: keyof typeof CHANGE = 'none'
    let applied: Counter | undefined
    let callOff = () => {}

    const call = async ({ name, input }: ToolCall): Promise<ToolResult> => {
      // Checked again here, because access can end while the client is still designing.
      if (ended || access.check(peer, binding)) return { status: 'revoked' }
      if (name !== APPLY.name || change !== 'none') return { status: 'refused', reason: 'Only one design can be applied.' }
      let proposed: Counter
      try {
        proposed = parseCounter(action, JSON.stringify(input))
      } catch {
        return { status: 'refused', reason: 'The design is not valid for this turn.' }
      }
      change = 'sent'
      try {
        await commit(action, proposed)
      } catch {
        change = 'rejected'
        return { status: 'failed' }
      }
      change = 'applied'
      applied = proposed
      return { status: 'completed', output: { applied: true } }
    }
    const schedule: Schedule = (ms, work) => (callOff = afterTimeout(ms, work))
    const fail = (result: RunResult): Error => {
      const code = result.status === 'finished' ? result.outcome : result.code
      const known = code === 'client_failed' && problem ? `client_failed: ${problem}.` : explain(code)
      ended ??= change === 'rejected' ? 'write_failed: The Workshop did not confirm the change.' : known
      return new Error(`${ended} ${CHANGE[change]}`)
    }

    const withdraw = access.approve({ binding, tools: [APPLY.name] })
    const run = createWorkshopRun({
      binding, prompt: counterRequest(action), tools: { definitions: [APPLY], call }, onEvent: () => {}, newId: randomUUID, schedule,
    })
    active = { run, withdraw }
    link.carry(run)
    const result = await run.result
    active = undefined
    // The approval lasts only as long as the turn, and no message can arrive after it.
    withdraw()
    link.release()
    callOff()
    if (result.status === 'finished' && result.outcome === 'completed' && applied) {
      sessionRef = result.sessionRef
      show('ready')
      return applied
    }
    const error = fail(result)
    closeTurn()
    throw error
  }

  return {
    /** Repeating an action returns its first answer, a failure included. Rejects with fixed texts only. */
    async perform(action: Action): Promise<Counter> {
      const earlier = turns.get(action)
      if (earlier) return earlier
      if (ended) throw new Error(ended)
      if (!link.online) throw new Error('disconnected: Reconnect first. Nothing was started.')
      if (active) throw new Error('busy: Wait for the current turn. Nothing was started.')
      if (action === 'edit' && sessionRef === null) throw new Error('unknown_session: Create the counter first. Nothing was started.')
      const started = perform(action)
      turns.set(action, started)
      return started
    },
    /** The person cancels. Final, like the other ways to end the session. */
    stop: () => end('cancelled', () => active?.run.cancel()),
    revoke: () => end('permission_revoked', () => active?.withdraw()),
    /** The transport is lost. A running turn waits for 30 seconds. */
    disconnect: () => link.drop(),
    reconnect() {
      if (!ended) link.restore()
    },
    close() {
      end('host_stopped', () => link.drop()) // A closed bridge answers nothing, so the Workshop settles alone.
      bridge.close()
    },
  }
}
