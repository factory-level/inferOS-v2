import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { Action, Counter } from '../../infra/host-clients/counter.ts'
import { listGadgets, readAnswer, type RunCli } from '../workshop-journey/observer.ts'
import { Incomplete, Mismatch } from '../workshop-journey/outcome.ts'
import { checkDesign, CLIENT_FILE, clientSource, readDesign, SERVER_FILE, SERVER_SOURCE } from './gadget.ts'

/** What is committed in the Workshop, read back through the CLI. */
export interface Receipt {
  gadgetId: number
  head: string
  /** Every commit reachable from the head, including the empty one a new Gadget starts with. */
  revisions: number
  design: Counter
}

export interface CounterStore {
  apply(action: Action, design: Counter): Promise<Receipt>
  observe(): Promise<Receipt>
  /** Permanent. No write is sent after this returns; one already sent may still land. */
  revoke(): void
}

/** The adapter would not do this. The message is ours, so it is safe to print and store. */
export class Refused extends Error {
  override name = 'Refused'
}

/** The name in the Workshop. It stays the same when an edit changes the heading inside the Gadget. */
export const GADGET_TITLE = 'Synthetic counter'
/** Without a name, the Workshop may ask a model to choose one. */
const BINDING_NAME = 'COUNTER'

const commit = z.string().regex(/^[0-9a-f]{40}$/)
const position = z.object({ generation: z.number(), revision: z.number() })
const chatList = z.array(z.object({ id: z.number() }))
const chatState = z.object({
  activeAgent: z.unknown().optional(),
  spawnerName: z.string().optional(),
  pendingActions: z.number().optional(),
  proposedChangeWorkpieces: z.array(z.number()).optional(),
  codeBase: position.extend({
    pins: z.array(z.object({ gadgetId: z.number(), baseCommit: commit, mergedCommit: commit })),
  }).optional(),
})
const commitLog = z.array(z.object({ oid: commit, parents: z.array(commit) }))
const fileList = z.array(z.tuple([z.string(), z.object({ kind: z.string(), text: z.string().optional() })]))

type Gadget = { id: number; head: string }
type Files = [path: string, text: string][]

/** Keeps one counter Gadget in one synthetic workspace: one create, then one edit. */
export function openCounter(run: RunCli, workspace: string, chatId: number): CounterStore {
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(workspace)) throw new Refused('the workspace id is not usable')
  if (!Number.isSafeInteger(chatId) || chatId < 0) throw new Refused('the chat id is not usable')

  const chat = String(chatId)
  const sent = new Set<Action>()
  let last: Receipt | undefined
  let busy = false
  let revoked = false

  const read = (...args: string[]) => run(['open-workspace', workspace, ...args])

  /** The only way to write. The action counts as used from its first write, whatever comes back. */
  function write(action: Action, ...args: string[]): Promise<string> {
    if (revoked) throw new Refused('access was revoked')
    sent.add(action)
    return run(['open-workspace', workspace, ...args])
  }

  async function readChat() {
    const chats = readAnswer(chatList, await read('list-chats'), 'chats')
    if (chats.length !== 1 || chats[0]?.id !== chatId) throw new Mismatch('the workspace does not hold exactly the given chat')
    const state = readAnswer(chatState, await read('get-chat-metadata', chat), 'chat')
    if (state.activeAgent !== undefined || state.spawnerName !== undefined) throw new Mismatch('the chat has an agent')
    // Accepting a chat also applies its pending actions, which are not ours to approve.
    if ((state.pendingActions ?? 0) > 0) throw new Mismatch('the chat has pending actions')
    return {
      proposed: state.proposedChangeWorkpieces ?? [],
      codeBase: state.codeBase ?? { generation: 0, revision: 0, pins: [] },
    }
  }

  /** Where a change can start: a chat that proposes nothing. */
  async function readBase(): Promise<z.infer<typeof position>> {
    const { proposed, codeBase: { generation, revision, pins } } = await readChat()
    if (proposed.length > 0 || pins.length > 0) throw new Mismatch('the chat already has pending changes')
    return { generation, revision }
  }

  const readLog = async (head: string) => {
    const log = readAnswer(commitLog, await read('get-commit-log', head), 'revisions')
    if (log[0]?.oid !== head) throw new Mismatch('the revisions do not start at the head')
    return log
  }

  async function onlyGadget(): Promise<Gadget> {
    const [gadget, ...more] = await listGadgets(run, workspace)
    if (gadget === undefined) throw new Incomplete('the workspace has no Gadget')
    if (more.length > 0 || gadget.title !== GADGET_TITLE) throw new Mismatch('the workspace does not hold exactly one counter')
    return gadget
  }

  async function observe(): Promise<Receipt> {
    const { id, head } = await onlyGadget()
    const log = await readLog(head)
    const answer = await read('read-files-at-commit', head, JSON.stringify([CLIENT_FILE, SERVER_FILE]))
    const files = new Map(readAnswer(fileList, answer, 'files'))
    const client = files.get(CLIENT_FILE)
    if (client?.kind === 'absent') throw new Incomplete('the Gadget has no counter yet')
    if (files.get(SERVER_FILE)?.text !== SERVER_SOURCE) throw new Mismatch('the stored Gadget is not one this adapter wrote')
    return { gadgetId: id, head, revisions: log.length, design: readDesign(client?.text ?? '') }
  }

  /** Submits the files on a pinned head, accepts them once, and proves the result with new reads. */
  async function save(action: Action, gadget: Gadget, files: Files, design: Counter): Promise<Receipt> {
    const before = await readLog(gadget.head)
    const base = await readBase()
    const landed = readAnswer(position, await write(action, 'submit-code-change', chat, JSON.stringify({
      ...base,
      clientId: randomUUID(),
      seq: 1,
      pins: [{ gadgetId: gadget.id, baseCommit: gadget.head }],
      change: { [gadget.id]: files.map(([path, text]) => [path, { set: text }]) },
    })), 'submitted change')

    // Accept takes everything in the chat, so first make sure it holds this change and nothing else.
    const { proposed, codeBase } = await readChat()
    const pin = { gadgetId: gadget.id, baseCommit: gadget.head, mergedCommit: gadget.head }
    const expected = { generation: base.generation, revision: base.revision + 1 }
    if (!isDeepStrictEqual(landed, expected) || !isDeepStrictEqual(codeBase, { ...expected, pins: [pin] }) ||
      !isDeepStrictEqual(proposed, [gadget.id])) {
      throw new Mismatch('the chat holds more than this change')
    }

    // `through: -1` leaves out any action that appeared since.
    const accepted = await write(action, 'merge-changes', chat, '--options', '{"through":-1}')
    const { outcome } = readAnswer(z.object({ outcome: z.string() }), accepted, 'accept')
    if (outcome !== 'merged') throw new Mismatch('the change was not accepted')

    const receipt = await observe()
    const after = await readLog(receipt.head)
    if (receipt.gadgetId !== gadget.id || !isDeepStrictEqual(receipt.design, design)) {
      throw new Mismatch('the stored counter is not the requested one')
    }
    if (!isDeepStrictEqual(after[0]?.parents, [gadget.head]) || !isDeepStrictEqual(after.slice(1), before)) {
      throw new Mismatch('the change did not add exactly one revision')
    }
    await readBase()
    return receipt
  }

  async function create(design: Counter): Promise<Receipt> {
    if ((await listGadgets(run, workspace)).length > 0) throw new Refused('the workspace already has a Gadget')
    await readBase()
    await write('create', 'create-gadget', GADGET_TITLE, '--binding-name', BINDING_NAME, 'list-bindings')
    return save('create', await onlyGadget(), [[CLIENT_FILE, clientSource(design)], [SERVER_FILE, SERVER_SOURCE]], design)
  }

  async function edit(design: Counter): Promise<Receipt> {
    const stored = await observe()
    if (last !== undefined && !isDeepStrictEqual(stored, last)) throw new Mismatch('the counter changed since it was created')
    if (stored.design.increment !== 1) throw new Refused('the counter was already edited')
    return save('edit', { id: stored.gadgetId, head: stored.head }, [[CLIENT_FILE, clientSource(design)]], design)
  }

  return {
    observe,
    revoke() { revoked = true },
    async apply(action, requested) {
      if (revoked) throw new Refused('access was revoked')
      if (busy) throw new Refused('another request is still running')
      if (sent.has(action)) throw new Refused(`the ${action} was already sent`)
      const design = checkDesign(action, requested)
      busy = true
      try {
        last = await (action === 'create' ? create(design) : edit(design))
        return last
      } finally {
        busy = false
      }
    },
  }
}
