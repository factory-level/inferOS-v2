import { z } from 'zod'
import { ClientStopped } from './channel.ts'
import { selectModel, type Choice, type ClientName } from './catalog.ts'

export interface Selection {
  client: ClientName
  model: string
  effort: string
}

export interface PinnedClient extends Selection {
  resolved: string
}

export type Action = 'create' | 'edit'
export type Update = (phase: 'selecting' | 'generating' | 'validating' | 'ready') => void
export interface Offer {
  choices: readonly Choice[]
  /** An unknown limit is never presented as a guarantee about billing. */
  paidExtras: 'unknown'
  exhausted: boolean | null
}

export function pin(offer: Offer, requested: Selection): PinnedClient {
  if (offer.exhausted) throw new ClientStopped('check plan limits')
  const choice = offer.choices.find(x => x.id === requested.model)
  if (!choice || !selectModel(offer.choices, requested.model, requested.effort)) {
    throw new ClientStopped('selection unavailable')
  }
  const resolved = choice.resolved ?? (requested.client === 'codex' ? choice.id : null)
  if (!resolved) throw new ClientStopped('client mismatch')
  return { ...requested, resolved }
}

// A product model proposes a tiny declarative Gadget. Only the Workshop translates it to files.
const label = z.string().regex(/^[A-Za-z][A-Za-z0-9 +!-]{0,35}$/)
const design = z.strictObject({
  title: label, label, increment: z.union([z.literal(1), z.literal(2)]), color: z.enum(['blue', 'green', 'purple']),
})
export type Counter = z.infer<typeof design>

export function counterRequest(action: Action) {
  return 'Design the counter Gadget for this synthetic local Workshop. Return ONLY one compact JSON object, no Markdown. ' +
    'Use exactly these fields. title and label must be English labels starting with a letter and containing only letters, spaces and digits, up to 36 characters. ' +
    'Use color from blue, green, purple. ' +
    (action === 'create'
      ? 'Create a counter with a descriptive button label. Use the number 1 for increment.'
      : 'Edit the existing counter so one click adds two. Change the visible label to reflect this. Use the number 2 for increment.')
}

/** A response can describe a counter. It cannot supply script, files, destinations or a command. */
export function parseCounter(action: Action, reply: string): Counter {
  try {
    if (reply.length > 500) throw new ClientStopped('unexpected reply')
    const data: unknown = JSON.parse(reply)
    const parsed = design.safeParse(data)
    if (parsed.success && parsed.data.increment === (action === 'create' ? 1 : 2)) return parsed.data
  } catch { /* Never include an untrusted reply in a diagnostic. */ }
  throw new ClientStopped('unexpected reply')
}

export interface ProductTurn {
  selected: PinnedClient
  run(action: Action, onUpdate: Update): Promise<Counter>
  close(): void
}

/** No retries or implicit follow-ups. A cancelled, failed or completed pair cannot consume another turn. */
export function twoTurns(selected: PinnedClient, send: (action: Action, onUpdate: Update) => Promise<string>, stop: () => void): ProductTurn {
  let next: Action | null = 'create'
  let stopped = false
  function close() {
    if (stopped) return
    stopped = true
    next = null
    stop()
  }
  return {
    selected, close,
    async run(action, onUpdate) {
      if (action !== next) throw new ClientStopped('unsupported request')
      next = null
      try {
        const text = await send(action, onUpdate)
        if (stopped) throw new ClientStopped('client stopped')
        onUpdate('validating')
        const counter = parseCounter(action, text)
        if (action === 'create') next = 'edit'
        else close()
        onUpdate('ready')
        return counter
      } catch (error) {
        close()
        throw error
      }
    },
  }
}
