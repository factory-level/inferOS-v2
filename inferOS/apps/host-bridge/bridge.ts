/**
 * The host's end. It runs in its own process beside the official clients and outside the Worker. It opens no
 * port and runs no command: a transport hands it text, and adapters reach the clients.
 */
import { z } from 'zod'
import type { Access, Peer } from './access.ts'
import { type ClientRun, clientEvent, type HostClientAdapter } from './adapter.ts'
import {
  type Binding, type ClientStatus, clientStatus, type Command, decodeCommand, encode, MAX_EVENTS, MAX_MESSAGE_LENGTH,
  type Outcome, PROTOCOL_VERSION, type Refusal, type Reply, type RunEvent, read, type ToolCall, toolCall, type ToolResult,
} from './protocol.ts'

export type { Peer } from './access.ts'
/** Runs `work` after `ms`. Returns a way to call it off. */
export type Schedule = (ms: number, work: () => void) => () => void
/** For the person at the host. The client may still be working after an interrupt that failed. */
export interface Problem {
  runId: string
  code: 'interrupt_failed'
}

export interface HostBridgeOptions {
  /** The same values as the kernel's WORKSHOP_ENVIRONMENT. Anything but `development` or `test` throws. */
  environment: unknown
  /** At most one for each provider. */
  adapters: readonly HostClientAdapter[]
  access: Access
  /** How long a run waits for the Workshop to reconnect, and for a client to stop. */
  graceMs?: number
  schedule?: Schedule
  onProblem?: (problem: Problem) => void
}

export interface HostConnection {
  receive(text: string): void
  /** The transport was lost. Runs wait for a new connection. */
  close(): void
}

export interface HostBridge {
  /** `peer` must come from the transport's own authentication. */
  connect(peer: Peer, send: (text: string) => void): HostConnection
  /** Stops every run. */
  close(): void
}

export const GRACE_MS = 30_000
export const afterTimeout: Schedule = (ms, work) => {
  const timer = setTimeout(work, ms)
  return () => clearTimeout(timer)
}

const STOPPED: ToolResult = { status: 'refused', reason: 'The run has stopped.' }
const NOT_OFFERED: ToolResult = { status: 'refused', reason: 'This tool is not available in this run.' }

/** Why this client may not take the run. There is no fallback to another client, model or account. */
function unfit(status: ClientStatus, { model, effort }: Binding): Outcome | undefined {
  if (status.availability === 'missing') return 'provider_missing'
  if (status.availability === 'signed_out') return 'signed_out'
  if (status.availability === 'unreadable') return 'client_failed'
  if (status.authentication === 'api_key') return 'api_key_billing'
  if (!status.hostToolsDisabled) return 'host_tools_enabled'
  const offered = status.models.find(({ id }) => id === model)
  if (!offered || (effort !== null && !offered.efforts.includes(effort))) return 'model_unavailable'
  return undefined
}

async function describe(adapter: HostClientAdapter | undefined, signal: AbortSignal): Promise<ClientStatus> {
  if (!adapter) return { availability: 'missing' }
  try {
    return read(clientStatus, await adapter.describe(signal)) ?? { availability: 'unreadable' }
  } catch {
    return { availability: 'unreadable' }
  }
}

interface Connection {
  send(reply: Reply): void
}
type StartCommand = Extract<Command, { type: 'run.start' }>

interface PendingCall {
  /** To tell a repeated call from another one with the same ID. */
  content: string
  offered: boolean
  settled: boolean
  /** What the client is told once `done` resolves. */
  result: ToolResult
  done: PromiseWithResolvers<void>
}

interface RunOptions {
  start: StartCommand
  adapter: HostClientAdapter | undefined
  access: Access
  graceMs: number
  schedule: Schedule
  onProblem: (problem: Problem) => void
}

/** One run, from its start to the single `finished` event. It outlives the connections that watch it. */
function openRun({ start, adapter, access, graceMs, schedule, onProblem }: RunOptions) {
  const { binding, prompt, tools } = start
  const events: RunEvent[] = []
  const calls = new Map<string, PendingCall>()
  const describing = new AbortController()
  let connection: Connection | undefined
  let client: ClientRun | undefined
  let sessionRef: string | null = null
  let finished = false
  let stopWaiting = () => {}

  const sendEvent = (event: RunEvent, sequence: number) =>
    connection?.send({ version: PROTOCOL_VERSION, type: 'run.event', binding, sequence, event })

  const interrupt = async (running: ClientRun) => {
    const late = Promise.withResolvers<void>()
    const callOff = schedule(graceMs, late.resolve)
    const expired = late.promise.then(() => {
      throw new Error('the client did not stop')
    })
    try {
      await Promise.race([running.interrupt(), expired])
    } catch {
      onProblem({ runId: binding.runId, code: 'interrupt_failed' })
    } finally {
      callOff()
    }
  }

  /** Everything that ends a run comes through here. From then on nothing from the client goes out or in. */
  const finish = (outcome: Outcome) => {
    if (finished) return
    finished = true
    stopWaiting()
    describing.abort()
    sendEvent({ type: 'finished', outcome, sessionRef }, events.push({ type: 'finished', outcome, sessionRef }))
    for (const call of calls.values()) call.done.resolve()
    if (client && outcome !== 'completed') void interrupt(client)
  }

  const publish = (event: RunEvent) => {
    if (finished) return
    if (events.length === MAX_EVENTS - 1) finish('limit_reached')
    else sendEvent(event, events.push(event))
  }

  const callTool = async (raw: ToolCall): Promise<ToolResult> => {
    if (finished) return STOPPED
    const call = read(toolCall, raw)
    const content = JSON.stringify([call?.name, call?.input])
    const earlier = call && calls.get(call.callId)
    // The envelope around a call is far smaller than the other half of the limit.
    if (!call || content.length > MAX_MESSAGE_LENGTH / 2 || (earlier && earlier.content !== content)) {
      finish('client_failed')
      return STOPPED
    }
    const offered = tools.some(({ name }) => name === call.name)
    const pending = earlier ?? {
      content, offered, settled: !offered, result: offered ? STOPPED : NOT_OFFERED, done: Promise.withResolvers<void>(),
    }
    if (!earlier) {
      calls.set(call.callId, pending)
      if (offered) publish({ type: 'tool.call', ...call })
      else {
        publish({ type: 'tool.refused', callId: call.callId, name: call.name })
        pending.done.resolve()
      }
    }
    await pending.done.promise
    return pending.result
  }

  const follow = async (events: AsyncIterable<unknown>) => {
    for await (const raw of events) {
      if (finished) return
      const event = read(clientEvent, raw)
      if (event?.type === 'session' && sessionRef === null) {
        sessionRef = event.sessionRef
        access.rememberSession(sessionRef, binding)
        publish({ type: 'started', sessionRef })
      } else if (event?.type === 'text' && sessionRef !== null) publish(event)
      else return finish(event?.type === 'completed' && sessionRef !== null ? 'completed' : 'client_failed')
    }
    finish('client_failed')
  }

  const drive = async () => {
    const problem = unfit(await describe(adapter, describing.signal), binding)
    if (finished) return
    if (problem || !adapter) return finish(problem ?? 'provider_missing')
    const request = { model: binding.model, effort: binding.effort, prompt, tools, callTool }
    client = binding.sessionRef === null ? adapter.start(request) : adapter.resume(binding.sessionRef, request)
    await follow(client.events)
  }

  return {
    start,
    finish,
    begin: () => void drive().catch(() => finish('client_failed')),
    isWatchedBy: (other: Connection) => connection === other,
    /** Moves the run to this connection and sends what it missed, with every call still waiting for an answer. */
    attach(next: Connection, afterSequence: number) {
      stopWaiting()
      connection = next
      for (const [index, event] of events.entries()) {
        const unanswered = event.type === 'tool.call' && !finished && !calls.get(event.callId)?.settled
        if (index + 1 > afterSequence || unanswered) sendEvent(event, index + 1)
      }
    },
    detach() {
      connection = undefined
      if (!finished) stopWaiting = schedule(graceMs, () => finish('disconnected'))
    },
    settle(callId: string, result: ToolResult): Refusal | undefined {
      if (finished) return undefined
      const call = calls.get(callId)
      if (!call?.offered) return 'unknown_call'
      // A reconnection can deliver an answer twice. The first one stands.
      if (call.settled) return undefined
      call.settled = true
      publish({ type: 'tool.settled', callId, status: result.status })
      if (result.status === 'awaiting_decision') finish('awaiting_decision')
      else if (result.status === 'revoked') finish('permission_revoked')
      else {
        call.result = result
        call.done.resolve()
      }
      return undefined
    },
  }
}

export function createHostBridge(options: HostBridgeOptions): HostBridge {
  const { access, graceMs = GRACE_MS, schedule = afterTimeout, onProblem = () => {} } = options
  if (!z.enum(['development', 'test']).safeParse(options.environment).success) {
    throw new Error('The host bridge runs only in local development.')
  }
  const adapters = new Map(options.adapters.map((adapter) => [adapter.provider, adapter]))
  if (adapters.size !== options.adapters.length) {
    throw new Error(`Give one adapter for each provider, not ${options.adapters.map(({ provider }) => provider).join(', ')}.`)
  }
  const runs = new Map<string, ReturnType<typeof openRun>>()
  const closing = new AbortController()

  const startRun = (connection: Connection, command: StartCommand): Refusal | undefined => {
    const { binding, tools } = command
    const existing = runs.get(binding.runId)
    if (existing) {
      if (encode(existing.start) !== encode(command)) return 'run_exists'
      existing.attach(connection, 0)
      return undefined
    }
    if (!tools.every(({ name }) => access.mayUse(binding.runId, name))) return 'tool_not_approved'
    if (!access.mayResume(binding)) return 'unknown_session'
    const run = openRun({ start: command, adapter: adapters.get(binding.provider), access, graceMs, schedule, onProblem })
    runs.set(binding.runId, run)
    access.watch(binding.runId, (ending) => {
      run.finish(ending)
      runs.delete(binding.runId)
    })
    run.attach(connection, 0)
    run.begin()
    return undefined
  }

  const describeClient = async (connection: Connection, peer: Peer, { id, binding }: Command) => {
    const status = await describe(adapters.get(binding.provider), closing.signal)
    const code = access.check(peer, binding)
    connection.send(code
      ? { version: PROTOCOL_VERSION, type: 'request.refused', replyTo: id, code }
      : { version: PROTOCOL_VERSION, type: 'client.described', replyTo: id, binding, status })
  }

  const handle = (connection: Connection, peer: Peer, command: Command): Refusal | undefined => {
    const refusal = access.check(peer, command.binding)
    if (refusal) return refusal
    if (command.type === 'run.start') return startRun(connection, command)
    if (command.type === 'client.describe') {
      void describeClient(connection, peer, command)
      return undefined
    }
    const run = runs.get(command.binding.runId)
    if (!run) return 'no_such_run'
    if (command.type === 'tool.result') return run.settle(command.callId, command.result)
    if (command.type === 'run.attach') run.attach(connection, command.afterSequence)
    else run.finish('cancelled')
    return undefined
  }

  return {
    connect(peer, send) {
      if (closing.signal.aborted) throw new Error('The host bridge is closed.')
      let open = true
      const close = () => {
        if (!open) return
        open = false
        for (const run of runs.values()) if (run.isWatchedBy(connection)) run.detach()
      }
      const connection: Connection = {
        send(reply) {
          if (!open) return
          try {
            send(encode(reply))
          } catch {
            close()
          }
        },
      }
      return {
        receive(text) {
          if (!open || closing.signal.aborted) return
          const decoded = decodeCommand(text)
          const replyTo = decoded.ok ? decoded.message.id : decoded.id
          const code = decoded.ok ? handle(connection, peer, decoded.message) : decoded.code
          if (code) connection.send({ version: PROTOCOL_VERSION, type: 'request.refused', replyTo, code })
        },
        close,
      }
    },
    close() {
      closing.abort()
      for (const run of runs.values()) run.finish('host_stopped')
    },
  }
}
