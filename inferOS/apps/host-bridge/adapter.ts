/**
 * What a provider has to supply. One adapter wraps one official client on the developer's machine. The
 * bridge checks what it returns and decides everything else. docs/host-bridge.md lists the duties that the
 * types cannot express.
 */
import { z } from 'zod'
import { type ClientStatus, type Provider, type ToolCall, type ToolDefinition, type ToolResult, toolDefinition } from './protocol.ts'

export const clientEvent = z.discriminatedUnion('type', [
  /** First, and once. The ID that `resume` takes. */
  z.strictObject({ type: z.literal('session'), sessionRef: toolDefinition.shape.name }),
  /** Join small pieces: a run has room for MAX_EVENTS events. */
  z.strictObject({ type: z.literal('text'), text: z.string().min(1).max(100_000) }),
  /** The turn is done. Nothing after it is read. */
  z.strictObject({ type: z.literal('completed') }),
  /** Keep the reason on the host. Error texts can hold private data. */
  z.strictObject({ type: z.literal('failed') }),
])
export type ClientEvent = z.infer<typeof clientEvent>

export interface ClientRequest {
  model: string
  /** Null leaves it to the client. */
  effort: string | null
  prompt: string
  /** The only tools the client may be given. */
  tools: readonly ToolDefinition[]
  /**
   * Runs a tool in the Workshop, behind its Gatekeepers. Never rejects. Repeating a call ID with the same
   * call gives the first answer. After the run has stopped, every call is refused.
   */
  callTool(call: ToolCall): Promise<ToolResult>
}

export interface ClientRun {
  /** Ends soon after `interrupt`. Ending before `completed` counts as a failure. */
  events: AsyncIterable<ClientEvent>
  /** Settles once the client has stopped working. Called at most once. */
  interrupt(): Promise<void>
}

export interface HostClientAdapter {
  readonly provider: Provider
  /** Whether the client is installed, how it is signed in and which models it has. Starts no turn. */
  describe(signal: AbortSignal): Promise<ClientStatus>
  start(request: ClientRequest): ClientRun
  resume(sessionRef: string, request: ClientRequest): ClientRun
}
