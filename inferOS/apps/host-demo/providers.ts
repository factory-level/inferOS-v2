import { randomUUID } from 'node:crypto'
import { claudeCatalog } from '../../infra/host-clients/claude.ts'
import { codexCatalog } from '../../infra/host-clients/codex.ts'
import { pin, twoTurns, type Offer, type ProductTurn, type Selection } from '../../infra/host-clients/counter.ts'
import { readHostState, type Client, type HostState } from '../workshop-picker/selection.ts'
import type { Manifest } from '../workshop-journey/manifest.ts'
import { Incomplete } from '../workshop-journey/outcome.ts'

export interface Adapter {
  offer: Offer
  start(request: Selection): Promise<ProductTurn>
}

export type Mode = 'scripted' | 'subscription'

/** A development run may use a server-backed client only with an explicit opt-in. */
export const requireDevelopment = () => {
  if (process.env['WORKSHOP_ENVIRONMENT'] !== 'development' && process.env['WORKSHOP_ENVIRONMENT'] !== 'test') {
    throw new Incomplete('the counter demonstration needs a local development Workshop')
  }
}

export function scripted(client: Client): Adapter {
  const offer: Offer = {
    choices: [{ id: 'sample-' + client, resolved: 'sample-' + client, efforts: ['low'] }], exhausted: false, paidExtras: 'unknown',
  }
  return {
    offer,
    async start(request) {
      if (request.client !== client) throw new Incomplete('this is the other agent')
      return twoTurns(pin(offer, request), async (action, update) => {
        update('generating')
        const first = action === 'create'
        return JSON.stringify({ title: 'Visit counter', label: first ? 'Add 1' : 'Add 2', increment: first ? 1 : 2, color: first ? 'blue' : 'green' })
      }, () => {})
    },
  }
}

/** Never take a replacement if one provider, account or model is unavailable. */
export async function providers(mode: Mode, signal: AbortSignal) {
  requireDevelopment()
  const lookup = async (client: Client) => {
    if (mode === 'scripted') return scripted(client)
    try {
      return await (client === 'codex' ? codexCatalog(signal) : claudeCatalog(signal))
    } catch {
      return undefined
    }
  }
  const [codex, claude] = await Promise.all([lookup('codex'), lookup('claude')])
  return { codex, claude }
}

export function stateFor(manifest: Manifest, chat: number, adapters: Record<Client, Adapter | undefined>): HostState {
  const { url, owner, runId, workspace } = manifest
  const catalog = (client: Client) => {
    const adapter = adapters[client]
    return adapter ? { client, availability: 'available', ...adapter.offer }
      : { client, availability: 'unavailable', choices: [], exhausted: null, paidExtras: 'unknown' }
  }
  return readHostState({
    binding: { origin: url, runId, owner, workspace, conversation: String(chat), accountGeneration: randomUUID() },
    catalogs: [catalog('codex'), catalog('claude')],
  })
}
