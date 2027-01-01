import { z } from 'zod'
import { clientIdentity, type Identity, modelChoices } from './catalog.ts'
import { type Channel, ClientStopped, during, openClient, readUntil } from './channel.ts'
import { envelope, readAnswer } from './answers.ts'
import { counterRequest, type Offer, pin, type ProductTurn, type Selection, twoTurns } from './counter.ts'

const selection = z.object({
  thread: z.object({ id: z.string().min(1) }), model: z.string(), modelProvider: z.literal('openai'),
  approvalPolicy: z.literal('never'), sandbox: z.object({ type: z.literal('readOnly'), networkAccess: z.literal(false) }),
})
const connectors = z.object({
  data: z.array(z.object({
    name: z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/),
    runtimeStatus: z.string().nullable(), tools: z.record(z.string(), z.unknown()),
    resources: z.array(z.unknown()), resourceTemplates: z.array(z.unknown()),
  })).max(100),
  nextCursor: z.null(),
})
const page = z.object({ data: z.array(z.unknown()), nextCursor: z.null() })
const started = z.object({ turn: z.object({ id: z.string().min(1) }) })
const limits = z.object({ rateLimits: z.object({
  spendControlReached: z.boolean().nullable(), rateLimitReachedType: z.string().nullable(),
  primary: z.object({ usedPercent: z.number() }).nullish(), secondary: z.object({ usedPercent: z.number() }).nullish(),
}) })

function limitReached(reply: unknown): boolean | null {
  const result = limits.safeParse(reply)
  if (!result.success) return null
  const info = result.data.rateLimits
  if (info.rateLimitReachedType || [info.primary, info.secondary].some(window => window && window.usedPercent >= 100)) return true
  return info.spendControlReached
}

async function initialize(io: Channel) {
  let id = 0
  async function request(method: string, params: unknown = {}) {
    io.write({ id: ++id, method, params })
    return readUntil(io, data => {
      const message = envelope.parse(data)
      if (message.id === undefined) {
        if (message.method === 'error' || message.method === 'model/rerouted') throw new ClientStopped('client mismatch')
        return undefined
      }
      if (message.method || message.id !== id || message.result === undefined) throw new ClientStopped('unexpected reply')
      return message.result
    })
  }
  await request('initialize', { clientInfo: { name: 'inferos_local', title: 'InferOS', version: '0.1.0' } })
  io.write({ method: 'initialized' })
  const account = () => request('account/read', { refreshToken: false })
  const servers = async (threadId?: string) => connectors.parse(
    await request('mcpServerStatus/list', { limit: 100, threadId, detail: 'toolsAndAuthOnly' }),
  ).data
  return { request, account, servers }
}

function launch(signal: AbortSignal, disabled: readonly string[]) {
  // Pin the provider in the typed model/list and thread/start requests. Verify the returned
  // provider and sandbox before sending a turn. No machine-wide endpoint setting is needed.
  const args = ['app-server', '--stdio', '--forced-login-method', 'chatgpt', '-c', 'web_search="disabled"']
  for (const feature of ['apps', 'plugins', 'shell_tool', 'unified_exec', 'multi_agent', 'image_generation']) {
    args.push('--disable', feature)
  }
  for (const name of disabled) args.push('-c', 'mcp_servers.' + name + '.enabled=false')
  return openClient('codex', args, signal)
}

type Connection = Awaited<ReturnType<typeof initialize>>

async function verifyAccess(connection: Connection, identity: Identity, thread: string) {
  if (identity.state !== 'subscription' || !identity.sameAccount(await connection.account())) {
    throw new ClientStopped('sign in on the host')
  }
  const current = await connection.servers(thread)
  const unsafe = current.some(service => service.runtimeStatus !== 'disabled' || Object.keys(service.tools).length > 0 ||
    service.resources.length > 0 || service.resourceTemplates.length > 0)
  if (unsafe) throw new ClientStopped('host tools enabled')
  if (limitReached(await connection.request('account/rateLimits/read'))) throw new ClientStopped('check plan limits')
}

/** The discovery connection never receives a prompt. All its connector registrations are disabled on the turn connection. */
export async function codexCatalog(signal: AbortSignal) {
  return during(launch(signal, []), async io => {
    const client = await initialize(io)
    const identity = clientIdentity('codex', await client.account())
    if (identity.state !== 'subscription') throw new ClientStopped('sign in on the host')
    const list = page.parse(await client.request('model/list', { modelProvider: 'openai', limit: 100, includeHidden: false }))
    const choices = modelChoices('codex', list.data)
    if (!choices.length) throw new ClientStopped('selection unavailable')
    const disabled = (await client.servers()).map(s => s.name)
    const offer: Offer = { choices, exhausted: limitReached(await client.request('account/rateLimits/read')), paidExtras: 'unknown' }
    return { offer, start: (request: Selection) => openTurn(request, signal, identity, offer, disabled) }
  })
}

async function openTurn(request: Selection, signal: AbortSignal, identity: Identity, offer: Offer,
  disabled: string[]): Promise<ProductTurn> {
  if (request.client !== 'codex') throw new ClientStopped('client mismatch')
  const selected = pin(offer, request)
  const io = launch(signal, disabled)
  try {
    const client = await initialize(io)
    const start = selection.parse(await client.request('thread/start', {
      model: selected.resolved, modelProvider: 'openai', ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only',
      baseInstructions: 'Provide just the requested JSON for a synthetic counter. Do not use any tool or file.',
    }))
    if (start.model !== selected.resolved) throw new ClientStopped('client mismatch')
    const threadId = start.thread.id
    return twoTurns(selected, async (action, onUpdate) => {
      onUpdate('selecting')
      await verifyAccess(client, identity, threadId)
      onUpdate('generating')
      const { turn } = started.parse(await client.request('turn/start', {
        threadId, model: selected.resolved, effort: selected.effort,
        input: [{ type: 'text', text: counterRequest(action), text_elements: [] }],
      }))
      const answer = await readAnswer(io, { client: 'codex', session: threadId, turn: turn.id })
      await verifyAccess(client, identity, threadId)
      return answer.text
    }, io.close)
  } catch (error) {
    io.close()
    throw error
  }
}
