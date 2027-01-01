import { isDeepStrictEqual } from 'node:util'
import { setTimeout as pause } from 'node:timers/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { Action, Counter, ProductTurn, Selection } from '../../infra/host-clients/counter.ts'
import { ClientStopped } from '../../infra/host-clients/channel.ts'
import { openCounterSession } from '../host-bridge/counter-session.ts'
import { openCounter, Refused, type Receipt } from '../workshop-counter/index.ts'
import { record, type Page } from '../workshop-journey/browser.ts'
import { GADGET_FRAME } from '../workshop-journey/feature-map.ts'
import { readAnswer } from '../workshop-journey/observer.ts'
import { Incomplete, Mismatch } from '../workshop-journey/outcome.ts'
import type { newFixtureSpace } from '../workshop-journey/prepare.ts'
import type { Failure } from '../workshop-picker/session.ts'
import { sameSelection } from '../workshop-picker/selection.ts'
import { requirePage, showPicker } from './panel.ts'
import { stateFor, type Mode, type providers } from './providers.ts'

type Link = ReturnType<typeof openCounterSession>
type Panel = Awaited<ReturnType<typeof showPicker>>
type Space = Awaited<ReturnType<typeof newFixtureSpace>>
type Adapters = Awaited<ReturnType<typeof providers>>

/** Each is proved by its own API read. `reload` is the only one made after the browser loaded the edit again. */
export type Stage = Action | 'reload'
type Seen = Awaited<ReturnType<typeof exerciseGadget>>

export interface Exercise {
  page: Page
  openTab(): Promise<Page>
  space: Space
  adapters: Adapters
  chat: number
  choice: Selection
  mode: Mode
  manual: boolean
  signal: AbortSignal
  out: string
  /** True for the designated recovery trial only. */
  interrupt: boolean
  current: () => Promise<void>
  event: (text: string) => void
  /** Called once a stage is proved. `seen` is what the browser showed, for the stage that compares the two. */
  checkpoint: (stage: Stage, receipt: Receipt, client: ProductTurn['selected'], seen?: Seen) => void
}

export function problem(error: unknown): Failure {
  if (error instanceof Error) {
    if (error.message.includes('sign in on the host')) return 'sign-in-required'
    if (error.message.includes('check plan limits')) return 'quota-exhausted'
    if (error.message.startsWith('cancelled:')) return 'stopped'
  }
  return error instanceof ClientStopped ? 'model-rejected' : 'no-answer'
}

/** Keep listening to this chat's controls until a single in-flight operation has settled. */
async function waitForTurn(panel: Panel, link: Link, id: string, action: Action, signal: AbortSignal) {
  const cancel = () => link.stop()
  signal.addEventListener('abort', cancel, { once: true })
  const answer = link.perform(action)
  // Observe rejection immediately, including when a page closes during a tool call.
  const settled = answer.then(() => true, () => true)
  let finished = false
  try {
    for (;;) {
      finished = await Promise.race([settled, pause(250, false)])
      if (finished) break
      const control = await panel.control()
      if (control?.action === 'stop' && control.requestId === id) link.stop()
      if (control?.action === 'reconnect') {
        link.reconnect()
        await panel.report(control.requestId, { state: 'done' })
      }
    }
    return await answer
  } finally {
    signal.removeEventListener('abort', cancel)
    if (!finished) link.stop()
    await settled
  }
}

/** A clean click result, including a zero on the page freshly loaded from the saved code. */
export async function exerciseGadget(page: Page, design: Counter) {
  const frame = page.frameLocator(GADGET_FRAME)
  await frame.getByRole('heading', { name: design.title, exact: true }).waitFor()
  await frame.getByText('0', { exact: true }).waitFor()
  await frame.getByRole('button', { name: design.label, exact: true }).click()
  await frame.getByText(String(design.increment), { exact: true }).waitFor()
  return { title: design.title, label: design.label, beforeClick: 0, afterClick: design.increment }
}

/** Workspace identity and the current run are rechecked outside the browser, including before each write. */
export async function exercise(options: Exercise) {
  const { mode, adapters, space: { run, manifest }, chat, page, choice, signal, manual, out, current, event } = options
  const host = stateFor(manifest, chat, adapters)
  const { owner, workspace, worktreeId, url: origin, runId } = manifest
  const storage = openCounter(run, workspace, chat)
  const receipts: Receipt[] = []
  let turn: ProductTurn | undefined
  let link: Link | undefined
  let disconnected = false
  let saved: Receipt | undefined
  let panel: Panel | undefined

  async function checkCurrent() {
    if (signal.aborted) throw new Incomplete('the time limit was reached')
    await current()
    const listed = await run(['open-workspace', workspace, 'list-chats'])
    const chats = readAnswer(z.array(z.object({ id: z.number() })), listed, 'counter chat list')
    if (chats.length !== 1 || chats[0]?.id !== chat) throw new Incomplete('the workspace no longer has exactly this chat')
    requirePage(page.url(), host)
  }
  async function commit(action: Action, design: Counter) {
    await checkCurrent()
    event('writing ' + action)
    saved = await storage.apply(action, design)
    receipts.push(saved)
  }
  const connect = (product: ProductTurn) => openCounterSession({
    origin, owner, workspace: 'workspace:' + workspace, worktreeId, runId, turn: product, commit,
    update(phase) {
      event(phase)
      if (options.interrupt && phase === 'generating' && !disconnected && link) {
        const active = link
        disconnected = true
        active.disconnect()
        event('bridge disconnected')
        setTimeout(() => { active.reconnect(); event('bridge reconnected') }, 350)
      }
    },
  })

  async function perform(action: Action, picker: Panel) {
    const adapter = adapters[choice.client]
    if (!adapter) throw new Incomplete('sign in with the selected subscription on the host')
    const { selection, requestId } = await picker.request(action, choice, manual, signal)
    await checkCurrent()
    try {
      if (!turn) {
        turn = await adapter.start(selection)
        if (!sameSelection(turn.selected, selection)) throw new Incomplete('the provider changed the selection')
        await checkCurrent()
        link = connect(turn)
      }
      if (!link) throw new Incomplete('the provider did not open a session')
      const design = await waitForTurn(picker, link, requestId, action, signal)
      if (!saved || !isDeepStrictEqual(saved.design, design)) throw new Mismatch('the saved counter differs from the proposal')
      // Keep the independently read log and file result even if a later browser step cannot finish.
      options.checkpoint(action, saved, turn.selected)
      const repeated = await link.perform(action)
      if (!isDeepStrictEqual(design, repeated) || receipts.length !== (action === 'create' ? 1 : 2)) {
        throw new Mismatch('a repeated request did not return its first answer')
      }
      await picker.report(requestId, { state: 'done', resolved: turn.selected.resolved })
      await picker.announce(action === 'create'
        ? 'Saved. Checking the counter in a new tab. This preview may still be empty.'
        : 'Edit saved. Reloading the counter to check that one click adds two.')
      await page.screenshot({ path: join(out, action + '-agent.png') })
      return design
    } catch (error) {
      await picker.report(requestId, { state: 'failed', code: problem(error) }).catch(() => undefined)
      throw error
    }
  }

  const chatUrl = origin + '/workspace/' + workspace + '?chat=' + chat

  // Creating a Gadget changes the layout of a conversation. Open the saved Gadget in a fresh
  // tab so the first click exercises the persisted code while the original picker stays bound.
  async function previewFirst(initial: Counter) {
    const preview = await options.openTab()
    try {
      preview.setDefaultTimeout(30_000)
      return await record(preview, join(out, 'first-click.webm'), async () => {
        await preview.goto(chatUrl)
        const click = await exerciseGadget(preview, initial)
        requirePage(preview.url(), host)
        await preview.screenshot({ path: join(out, 'created.png') })
        return click
      })
    } finally {
      await preview.close()
    }
  }

  const abort = () => { storage.revoke(); link?.stop() }
  signal.addEventListener('abort', abort, { once: true })
  try {
    await checkCurrent()
    panel = await showPicker(page, host, mode)
    const switched = manual ? false : await panel.select(choice)
    event('picker ready')
    await page.screenshot({ path: join(out, 'choice.png') })
    const initial = await perform('create', panel)
    const first = await previewFirst(initial)
    event('verified first click')
    await panel.announce('One click added one. Next, edit the counter to add two.')
    const changed = await perform('edit', panel)
    await panel.close()
    panel = undefined
    await page.goto(chatUrl)
    await page.frameLocator(GADGET_FRAME).getByRole('heading', { name: changed.title, exact: true }).waitFor()
    await page.reload()
    await checkCurrent()
    const second = await exerciseGadget(page, changed)
    await page.screenshot({ path: join(out, 'reloaded.png') })
    if (!saved || !turn || !link) throw new Incomplete('the counter has no completed turns')
    const stored = await storage.observe()
    if (!isDeepStrictEqual(stored, saved) || stored.revisions !== 3) throw new Mismatch('reload did not preserve the stored revision')
    options.checkpoint('reload', stored, turn.selected, second)
    event('verified second click after reload')
    link.revoke()
    storage.revoke()
    const refused = await storage.apply('edit', changed).then(() => false, (error: unknown) => error instanceof Refused && error.message === 'access was revoked')
    if (!refused || !isDeepStrictEqual(await storage.observe(), stored)) throw new Mismatch('the refused write changed the record')
    event('revoked edit refused with unchanged head')
    return {
      selected: turn.selected, modelChangedBeforeStart: switched, mode, turns: 2, receipts,
      clicks: [first, second], replay: 'unchanged', revoked: 'refused', disconnected, verifiedHead: stored.head,
    }
  } finally {
    signal.removeEventListener('abort', abort)
    storage.revoke()
    link?.close()
    turn?.close()
    await panel?.close().catch(() => undefined)
  }
}
