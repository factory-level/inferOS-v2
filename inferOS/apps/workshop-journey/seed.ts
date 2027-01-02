import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { FIXTURE } from './feature-map.ts'
import type { Manifest } from './manifest.ts'
import { listGadgets, readAnswer, type RunCli } from './observer.ts'
import { Incomplete } from './outcome.ts'

const codeBase = z.object({ generation: z.number(), revision: z.number() })

/** The pinned files as the one change that fills an empty Gadget. */
export const fixtureChange = (gadget: { id: number; head: string }, base: z.infer<typeof codeBase>) => ({
  ...base,
  clientId: randomUUID(),
  seq: 1,
  pins: [{ gadgetId: gadget.id, baseCommit: gadget.head }],
  change: { [gadget.id]: [[FIXTURE.file, { set: FIXTURE.before.stored }], ['server.js', { set: FIXTURE.server }]] },
})

/** Puts the pinned Gadget and its chat into the manifest's empty workspace, through the Workshop CLI. */
export async function seedFixture({ workspace }: Manifest, run: RunCli): Promise<void> {
  const inWorkspace = (...args: string[]) => run(['open-workspace', workspace, ...args])
  if (readAnswer(z.array(z.unknown()), await inWorkspace('list-chats'), 'chats').length > 0) {
    throw new Incomplete('the workspace is not empty; make a new one')
  }
  // An explicit name prevents the optional model call that would choose one.
  await inWorkspace('create-gadget', FIXTURE.gadgetTitle, '--binding-name', 'JOURNEY', 'list-bindings')
  const [gadget, ...more] = await listGadgets(run, workspace)
  if (gadget === undefined || more.length > 0) throw new Incomplete('the workspace should hold only the new Gadget')
  // No model: nothing here may start an agent.
  const chat = String(readAnswer(z.number(), await inWorkspace('new-chat', FIXTURE.chatMessage, 'null', 'review'), 'chat id'))
  const meta = readAnswer(z.object({ codeBase: codeBase.optional() }), await inWorkspace('get-chat-metadata', chat), 'chat')
  const change = fixtureChange(gadget, meta.codeBase ?? { generation: 0, revision: 0 })
  await inWorkspace('submit-code-change', chat, JSON.stringify(change))
  const accept = readAnswer(z.object({ outcome: z.string() }), await inWorkspace('merge-changes', chat), 'accept')
  if (accept.outcome !== 'merged') throw new Incomplete('the fixture was not accepted')
}
