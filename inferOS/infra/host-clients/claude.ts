import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import { clientIdentity, modelChoices } from './catalog.ts'
import { childEnvironment, type Channel, ClientStopped, during, isMissing, openClient, readUntil } from './channel.ts'
import { notice, readAnswer } from './answers.ts'
import { counterRequest, type Offer, pin, type ProductTurn, type Selection, twoTurns } from './counter.ts'

const accountStatus = promisify(execFile)
async function account(signal: AbortSignal): Promise<unknown> {
  const folder = mkdtempSync(join(tmpdir(), 'workshop-status-'))
  try {
    const reply = await accountStatus('claude', ['auth', 'status', '--json'], {
      env: childEnvironment(folder, process.env), cwd: folder, maxBuffer: 64 * 1024, signal, timeout: 25_000,
    })
    const parsed: unknown = JSON.parse(reply.stdout)
    return parsed
  } catch (error) { throw new ClientStopped(isMissing(error) ? 'unavailable' : 'sign in on the host') }
  finally { rmSync(folder, { recursive: true, force: true }) }
}

function openClaude(signal: AbortSignal, extra: string[]) {
  return openClient('claude', [
    '--print', '--verbose', '--input-format', 'stream-json', '--output-format', 'stream-json',
    '--no-session-persistence', '--no-chrome', '--safe-mode', '--tools', '', '--permission-mode', 'dontAsk',
    '--disable-slash-commands', '--strict-mcp-config', ...extra,
  ], signal)
}

const catalog = z.object({
  type: z.literal('control_response'),
  response: z.object({ request_id: z.literal('catalog'), subtype: z.literal('success'),
    response: z.object({ models: z.array(z.unknown()) }) }),
})

async function initialize(io: Channel) {
  io.write({ type: 'control_request', request_id: 'catalog', request: { subtype: 'initialize' } })
  return readUntil(io, item => {
    const { type } = notice.parse(item)
    if (type === 'system' || type === 'rate_limit_event') return undefined
    const info = catalog.parse(item).response.response
    const choices = modelChoices('claude', info.models)
    if (!choices.length) throw new ClientStopped('selection unavailable')
    return choices
  })
}

/** Probe official account status and the client control stream without a prompt or a generated answer. */
export async function claudeCatalog(signal: AbortSignal) {
  const identity = clientIdentity('claude', await account(signal))
  if (identity.state !== 'subscription') throw new ClientStopped('sign in on the host')
  const choices = await during(openClaude(signal, []), initialize)
  const offer: Offer = { choices, exhausted: null, paidExtras: 'unknown' }

  async function start(request: Selection): Promise<ProductTurn> {
    if (request.client !== 'claude') throw new ClientStopped('client mismatch')
    const selected = pin(offer, request)
    const io = openClaude(signal, ['--model', selected.resolved, '--effort', selected.effort])
    try {
      const latest = await initialize(io)
      if (pin({ ...offer, choices: latest }, request).resolved !== selected.resolved) throw new ClientStopped('client mismatch')
      let session: string | undefined
      return twoTurns(selected, async (action, onUpdate) => {
        onUpdate('selecting')
        if (identity.state !== 'subscription' || !identity.sameAccount(await account(signal))) throw new ClientStopped('sign in on the host')
        onUpdate('generating')
        io.write({ type: 'user', message: { role: 'user', content: counterRequest(action) }, parent_tool_use_id: null })
        const answer = await readAnswer(io, { client: 'claude', session, resolved: selected.resolved })
        if (!identity.sameAccount(await account(signal))) throw new ClientStopped('client mismatch')
        session = answer.session
        return answer.text
      }, io.close)
    } catch (error) {
      io.close()
      throw error
    }
  }
  return { offer, start }
}
