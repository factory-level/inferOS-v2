import { z } from 'zod'
import { type Channel, ClientStopped, readUntil } from './channel.ts'

/** The host chooses a protocol and binds its session before reading product output. */
export type AnswerSource =
  | { client: 'codex'; session: string; turn: string }
  | { client: 'claude'; session: string | undefined; resolved: string }

export const envelope = z.object({ type: z.never().optional(), id: z.int().optional(), method: z.string().optional(), result: z.unknown().optional(), params: z.unknown().optional() })
export const notice = z.object({ method: z.never().optional(), type: z.string(), subtype: z.string().optional() })

const update = z.object({ threadId: z.string(), turnId: z.string(),
  item: z.object({ type: z.string(), text: z.string().optional(), phase: z.string().nullish() }) })
const end = z.object({ threadId: z.string(), turn: z.object({ id: z.string(), status: z.literal('completed') }) })
const init = z.object({
  session_id: z.string().min(1), model: z.string(), tools: z.array(z.unknown()).length(0),
  mcp_servers: z.array(z.unknown()).length(0), permissionMode: z.literal('dontAsk'),
})
const assistant = z.object({
  session_id: z.string(), message: z.object({
    model: z.string(), content: z.array(z.object({ type: z.enum(['text', 'thinking', 'redacted_thinking']) })),
  }),
})
const completed = z.object({
  session_id: z.string(), subtype: z.literal('success'), is_error: z.literal(false), result: z.string().min(1),
  permission_denials: z.array(z.unknown()).length(0),
})

/** Ignore progress, enforce the selected session and reject requests for host operations.
 * Codex supplies the final text on an item. Claude supplies it on the successful result.
 */
export function readAnswer(io: Channel, source: AnswerSource) {
  let session = source.session
  let text: string | undefined
  let received = false
  return readUntil(io, raw => {
    if (source.client === 'codex') {
      const { id, method, params } = envelope.parse(raw)
      if (id !== undefined) throw new ClientStopped('unsupported request')
      if (method === 'error') throw new ClientStopped('client stopped')
      if (method === 'account/updated' || method === 'model/rerouted') throw new ClientStopped('client mismatch')
      if (method === 'item/started' || method === 'item/completed') {
        const { threadId, turnId, item } = update.parse(params)
        if (threadId !== session || turnId !== source.turn) throw new ClientStopped('client mismatch')
        if (!['agentMessage', 'userMessage', 'reasoning'].includes(item.type)) throw new ClientStopped('unsupported request')
        if (method === 'item/completed' && item.type === 'agentMessage' && item.phase !== 'commentary') {
          if (received || !item.text) throw new ClientStopped('unexpected reply')
          received = true
          text = item.text
        }
        return undefined
      }
      if (method !== 'turn/completed') return undefined
      const result = end.parse(params)
      if (result.turn.id !== source.turn || result.threadId !== session) throw new ClientStopped('client mismatch')
    } else {
      const { type, subtype } = notice.parse(raw)
      if (type === 'control_request' || type === 'tool_use' || type === 'error') throw new ClientStopped('unsupported request')
      if (type === 'system' && subtype === 'init') {
        const status = init.safeParse(raw)
        if (!status.success) throw new ClientStopped('host tools enabled')
        const { model, session_id: observed } = status.data
        if (model !== source.resolved || (session && observed !== session)) throw new ClientStopped('client mismatch')
        session = observed
        return undefined
      }
      if (type === 'assistant') {
        const output = assistant.parse(raw)
        if (output.session_id !== session || output.message.model !== source.resolved) throw new ClientStopped('client mismatch')
        received = true
        return undefined
      }
      if (type !== 'result') return undefined
      const result = completed.parse(raw)
      if (result.session_id !== session) throw new ClientStopped('client mismatch')
      text = result.result
    }
    if (!received || !text || !session) throw new ClientStopped('client mismatch')
    return { session, text }
  })
}
