/**
 * The Workshop's end of one run. It belongs where the kernel drives a chat turn. It runs the product tools,
 * each call once, and trusts nothing the host sends until it has been checked.
 */
import { afterTimeout, GRACE_MS, type Schedule } from './bridge.ts'
import {
  type Binding, type Command, decodeReply, encode, MAX_MESSAGE_LENGTH, type Outcome, PROTOCOL_VERSION, type Refusal,
  type RunEvent, sameBinding, type ToolCall, type ToolDefinition, type ToolResult,
} from './protocol.ts'

/** The Workshop's scoped tools. Permission is decided in `call`, every time, by their Gatekeepers. */
export interface ProductTools {
  definitions: ToolDefinition[]
  call(call: ToolCall): Promise<ToolResult>
}

export type RunResult =
  | { status: 'finished'; outcome: Outcome; sessionRef: string | null }
  | { status: 'refused'; code: Refusal }

export interface WorkshopRunOptions {
  binding: Binding
  prompt: string
  tools: ProductTools
  /** Each event once and in order. After a stop, only `finished`. */
  onEvent(event: RunEvent): void
  newId(): string
  graceMs?: number
  schedule?: Schedule
}

export type WorkshopRun = ReturnType<typeof createWorkshopRun>

const STOPPED: ToolResult = { status: 'refused', reason: 'The run has stopped.' }

export function createWorkshopRun({
  binding, prompt, tools, onEvent, newId, graceMs = GRACE_MS, schedule = afterTimeout,
}: WorkshopRunOptions) {
  let settle: (result: RunResult) => void = () => {}
  const result = new Promise<RunResult>((resolve) => {
    settle = resolve
  })
  const answers = new Map<string, Promise<ToolResult>>()
  const request = () => ({ version: PROTOCOL_VERSION, id: newId(), binding } as const)
  // Kept, because a start whose reply was lost has to be repeated exactly.
  const start: Command = { ...request(), type: 'run.start', prompt, tools: tools.definitions }
  let send: ((text: string) => void) | undefined
  let last = 0
  let sessionRef: string | null = null
  let stopping = false
  let finished = false
  let stopWaiting = () => {}

  const tell = (command: Command) => send?.(encode(command))
  const catchUp = () => tell({ ...request(), type: 'run.attach', afterSequence: last })

  /** Settles here without waiting for the host, which hears about it now or on the next connection. */
  const stop = (outcome: Outcome) => {
    stopping = true
    tell({ ...request(), type: 'run.cancel' })
    settle({ status: 'finished', outcome, sessionRef })
  }

  const runTool = async (call: ToolCall): Promise<ToolResult> => {
    if (stopping) return STOPPED
    try {
      return await tools.call(call)
    } catch {
      return { status: 'failed' }
    }
  }

  const answer = async (callId: string, pending: Promise<ToolResult>) => {
    const result = await pending
    const reply: Command = { ...request(), type: 'tool.result', callId, result }
    const fits = encode(reply).length <= MAX_MESSAGE_LENGTH
    tell(fits ? reply : { ...reply, result: { status: 'failed' } })
  }

  const accept = (event: RunEvent) => {
    last += 1
    if (event.type === 'started') sessionRef = event.sessionRef
    if (event.type === 'finished') {
      finished = true
      settle({ status: 'finished', outcome: event.outcome, sessionRef: event.sessionRef })
    }
    if (!stopping || finished) onEvent(event)
    if (event.type === 'tool.call') {
      const { callId, name, input } = event
      const pending = answers.get(callId) ?? runTool({ callId, name, input })
      answers.set(callId, pending)
      void answer(callId, pending)
    }
  }

  return {
    /** Never rejects. */
    result,
    /** Use this connection from now on. Starts the run, or catches up with it. */
    connected(next: (text: string) => void) {
      stopWaiting()
      send = next
      if (finished) return
      if (stopping) tell({ ...request(), type: 'run.cancel' })
      if (stopping || last > 0) catchUp()
      else tell(start)
    },
    disconnected() {
      send = undefined
      // A cancelled run has nothing to wait for. The host hears about it if the connection returns.
      if (stopping) settle({ status: 'finished', outcome: 'cancelled', sessionRef })
      else if (!finished) stopWaiting = schedule(graceMs, () => stop('disconnected'))
    },
    /** When connected, `result` is the host's own answer. */
    cancel() {
      if (!send) return stop('cancelled')
      stopping = true
      tell({ ...request(), type: 'run.cancel' })
    },
    receive(text: string) {
      if (finished) return
      const decoded = decodeReply(text)
      if (!decoded.ok) return stop('protocol_error')
      const { message } = decoded
      if (message.type === 'request.refused') return settle({ status: 'refused', code: message.code })
      if (message.type !== 'run.event' || !sameBinding(message.binding, binding)) return stop('protocol_error')
      const { event, sequence } = message
      if (sequence === last + 1) return accept(event)
      if (sequence > last) return catchUp()
      // Sent again because the host is still waiting for the answer.
      const pending = event.type === 'tool.call' ? answers.get(event.callId) : undefined
      if (event.type === 'tool.call' && pending) void answer(event.callId, pending)
    },
  }
}
