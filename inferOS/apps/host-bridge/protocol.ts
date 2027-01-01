/**
 * Version 1 of what the Workshop and the host bridge say to each other. Both ends check every message they
 * receive. No message can name a command, a file or a credential to the host. See docs/host-bridge.md.
 */
import { z } from 'zod'
import { loopbackOrigin } from '../../libs/workshop-run/origin.ts'

export const PROTOCOL_VERSION = 1
/** In characters. Applies to one message in either direction. */
export const MAX_MESSAGE_LENGTH = 1_000_000
/** A run that would pass this stops with `limit_reached`. Every event is kept for reconnection. */
export const MAX_EVENTS = 10_000

/** An opaque name. It has no slash, so a path on the host cannot be sent as one. */
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/)
const modelName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,127}$/)

export const PROVIDERS = ['codex', 'claude'] as const
export type Provider = (typeof PROVIDERS)[number]

export const bindingSchema = z.strictObject({
  /** The Workshop page's origin. Only this machine's own addresses are valid. */
  origin: z.string().refine(value => loopbackOrigin(value, 'bridge')),
  owner: id,
  workspace: id,
  worktreeId: id,
  /** Used for one run and never again. */
  runId: id,
  /** The client session to resume, or null for a new one. */
  sessionRef: id.nullable(),
  provider: z.enum(PROVIDERS),
  model: modelName,
  /** Null leaves the effort to the client. */
  effort: id.nullable(),
})
/** What one run was approved for. Every message about the run repeats all of it. */
export type Binding = Readonly<z.infer<typeof bindingSchema>>

export function sameBinding(a: Binding, b: Binding): boolean {
  return bindingSchema.keyof().options.every((field) => a[field] === b[field])
}

export const toolDefinition = z.strictObject({
  name: id,
  description: z.string().max(4_000),
  /** JSON Schema for the input. The Workshop checks inputs itself. */
  inputSchema: z.record(z.string(), z.json()),
})
export type ToolDefinition = z.infer<typeof toolDefinition>

export const toolCall = z.strictObject({ callId: id, name: id, input: z.json() })
export type ToolCall = z.infer<typeof toolCall>

export const toolResult = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('completed'), output: z.json() }),
  /** Nothing happened. The client may carry on. */
  z.strictObject({ status: z.literal('refused'), reason: z.string().max(2_000) }),
  /** Queued for a person. The run stops, and the decision is made in the Workshop. */
  z.strictObject({ status: z.literal('awaiting_decision'), actionId: z.int().min(1) }),
  /** The Workshop withdrew the run's access. The run stops. */
  z.strictObject({ status: z.literal('revoked') }),
  /** The tool broke, so nobody knows whether it had an effect. */
  z.strictObject({ status: z.literal('failed') }),
])
export type ToolResult = z.infer<typeof toolResult>

export const clientStatus = z.discriminatedUnion('availability', [
  z.strictObject({
    availability: z.literal('available'),
    /** How the client itself is signed in. `scripted` means there is no account at all. */
    authentication: z.enum(['subscription', 'api_key', 'scripted']),
    /** Whether the adapter switched off the client's own shell, file, network and extension tools. */
    hostToolsDisabled: z.boolean(),
    models: z.array(z.strictObject({ id: modelName, efforts: z.array(id).readonly() })).readonly(),
  }),
  z.strictObject({ availability: z.literal('missing') }),
  z.strictObject({ availability: z.literal('signed_out') }),
  z.strictObject({ availability: z.literal('unreadable') }),
])
export type ClientStatus = z.infer<typeof clientStatus>

/** Why a run ended. */
export const OUTCOME_CODES = [
  'completed', 'awaiting_decision', 'cancelled', 'permission_revoked', 'superseded', 'disconnected',
  'host_stopped', 'provider_missing', 'signed_out', 'api_key_billing', 'host_tools_enabled',
  'model_unavailable', 'client_failed', 'limit_reached', 'protocol_error',
] as const
export type Outcome = (typeof OUTCOME_CODES)[number]

/** What the person can do next. Shown on each side and never sent. */
export const OUTCOMES: Readonly<Record<Outcome, string>> = {
  completed: 'Nothing to do.',
  awaiting_decision: 'Approve or deny the action in the Workshop, then approve a new run that resumes this session.',
  cancelled: 'Start a new run to continue.',
  permission_revoked: 'Access was withdrawn. Approve a new run if it should continue.',
  superseded: 'A newer run was approved for this worktree. Use that one.',
  disconnected: 'The Workshop did not reconnect in time. Check what the run did, then approve a new one.',
  host_stopped: 'The host bridge was closed. Start it again and approve a new run.',
  provider_missing: 'Install the chosen client on this machine, or choose another one yourself.',
  signed_out: 'Sign in with the client itself. The bridge never handles the login.',
  api_key_billing: 'The client would bill an API key. Switch it to its subscription login.',
  host_tools_enabled: 'The client could reach this machine. Fix its adapter before using it.',
  model_unavailable: 'Choose a model and effort that the client lists.',
  client_failed: 'The client stopped unexpectedly. Check it on the host, then approve a new run.',
  limit_reached: 'The run sent too many events. Approve a new run with a smaller task.',
  protocol_error: 'The two ends disagree. Update and restart both, then approve a new run.',
}

/** Why a request was refused. A refusal changes nothing. */
export const REFUSAL_CODES = [
  'invalid_message', 'unsupported_version', 'not_approved', 'binding_mismatch', 'stale_binding',
  'permission_revoked', 'unknown_session', 'tool_not_approved', 'run_exists', 'no_such_run', 'unknown_call',
] as const
export type Refusal = (typeof REFUSAL_CODES)[number]

/** What the person can do next. */
export const REFUSALS: Readonly<Record<Refusal, string>> = {
  invalid_message: 'Update and restart both ends.',
  unsupported_version: 'Update both ends to the same protocol version.',
  not_approved: 'Approve this run on the host first.',
  binding_mismatch: 'The request differs from what was approved. Approve a run for exactly this request.',
  stale_binding: 'A newer run was approved for this worktree. Use that one.',
  permission_revoked: 'Access was withdrawn. Approve a new run if it should continue.',
  unknown_session: 'The session cannot be resumed here. Approve a run with a new session.',
  tool_not_approved: 'Approve a run that includes every tool it offers.',
  run_exists: 'This run was already started. Attach to it, or approve a new one.',
  no_such_run: 'The bridge does not know this run. Approve a new one.',
  unknown_call: 'The client did not make this call. Restart both ends.',
}

const envelope = { version: z.literal(PROTOCOL_VERSION) }
const request = { ...envelope, id, binding: bindingSchema }

/** From the Workshop to the host. */
const command = z.discriminatedUnion('type', [
  z.strictObject({ ...request, type: z.literal('client.describe') }),
  /** Sending the same start again is safe. It attaches from the beginning. */
  z.strictObject({
    ...request, type: z.literal('run.start'), prompt: z.string().min(1).max(200_000), tools: z.array(toolDefinition).max(200),
  }),
  z.strictObject({ ...request, type: z.literal('run.attach'), afterSequence: z.int().min(0) }),
  z.strictObject({ ...request, type: z.literal('run.cancel') }),
  z.strictObject({ ...request, type: z.literal('tool.result'), callId: id, result: toolResult }),
])
export type Command = z.infer<typeof command>

const runEvent = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('started'), sessionRef: id }),
  z.strictObject({ type: z.literal('text'), text: z.string() }),
  z.strictObject({ type: z.literal('tool.call'), ...toolCall.shape }),
  z.strictObject({ type: z.literal('tool.settled'), callId: id, status: z.enum(toolResult.options.map(({ shape }) => shape.status.value)) }),
  /** The client asked for a tool it was not offered. The host refused it. */
  z.strictObject({ type: z.literal('tool.refused'), callId: id, name: id }),
  /** Always the last event. */
  z.strictObject({ type: z.literal('finished'), outcome: z.enum(OUTCOME_CODES), sessionRef: id.nullable() }),
])
export type RunEvent = z.infer<typeof runEvent>

/** From the host to the Workshop. */
const reply = z.discriminatedUnion('type', [
  z.strictObject({ ...envelope, type: z.literal('request.refused'), replyTo: id.nullable(), code: z.enum(REFUSAL_CODES) }),
  z.strictObject({ ...envelope, type: z.literal('client.described'), replyTo: id, binding: bindingSchema, status: clientStatus }),
  /** `sequence` counts from 1 without gaps within a run. */
  z.strictObject({ ...envelope, type: z.literal('run.event'), binding: bindingSchema, sequence: z.int().min(1), event: runEvent }),
])
export type Reply = z.infer<typeof reply>

/** Undefined when the value does not fit, or is nested too deeply to check. */
export function read<T>(schema: z.ZodType<T>, value: unknown): T | undefined {
  try {
    return schema.safeParse(value).data
  } catch {
    return undefined
  }
}

export type Decoded<T> =
  | { ok: true; message: T }
  /** `id` is the request's own, if it could be read. The content is never repeated. */
  | { ok: false; code: 'invalid_message' | 'unsupported_version'; id: string | null }

function decode<T>(schema: z.ZodType<T>, text: string): Decoded<T> {
  let value: unknown
  try {
    value = text.length > MAX_MESSAGE_LENGTH ? undefined : JSON.parse(text)
  } catch {
    value = undefined
  }
  const message = read(schema, value)
  if (message !== undefined) return { ok: true, message }
  const head = z.object({ version: z.unknown(), id: id.nullable().catch(null) }).safeParse(value).data
  const supported = head?.version === undefined || head.version === PROTOCOL_VERSION
  return { ok: false, code: supported ? 'invalid_message' : 'unsupported_version', id: head?.id ?? null }
}

export const decodeCommand = (text: string): Decoded<Command> => decode(command, text)
export const decodeReply = (text: string): Decoded<Reply> => decode(reply, text)
export const encode = (message: Command | Reply): string => JSON.stringify(message)
