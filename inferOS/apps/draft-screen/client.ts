import type { Draft, Drafts, SaveDraftResult } from '../../domains/drafts/index.ts'
import { openEditor } from '../draft-fixture/editor.ts'

// Runs in the browser. It names what it needs from each element, because the browser's own types
// would be switched on for all of inferOS/. See docs/browser-journey.md.

interface Control {
  hidden: boolean
  focus(): void
  addEventListener(event: 'click' | 'change' | 'input', run: () => void | Promise<void>): void
}

interface Field extends Control {
  value: string
}

interface TextField extends Field {
  readOnly: boolean
}

interface Message {
  textContent: string | null
}

export interface ScreenParts {
  draft: Field
  title: TextField
  body: TextField
  save: Control & { disabled: boolean }
  retry: Control
  reload: Control
  status: Message
  alert: Message
}

/** One opened draft. A late answer for an earlier view is dropped. */
interface View {
  editor: ReturnType<typeof openEditor>
  phase: 'loading' | 'ready' | 'saving' | 'failed'
}

/** Resolves when the initial load has either opened the draft or offered a reload. */
export function startScreen(screen: ScreenParts, account: string, firstKey?: string): Promise<void> {
  const drafts = remoteDrafts(account)
  let current: View | undefined
  const newKey = () => {
    const key = firstKey ?? crypto.randomUUID()
    firstKey = undefined
    return key
  }

  const say = (status: string, alert = '') => {
    screen.status.textContent = status
    screen.alert.textContent = alert
  }
  const lockFields = (locked: boolean) => {
    screen.title.readOnly = locked
    screen.body.readOnly = locked
  }

  const load = async (view: View) => {
    view.phase = 'loading'
    screen.save.disabled = true
    screen.retry.hidden = true
    lockFields(true)
    say('Opening…')
    try {
      const draft = await view.editor.reload()
      if (view !== current) return
      screen.title.value = draft?.title ?? ''
      screen.body.value = draft?.body ?? ''
      view.phase = 'ready'
      screen.save.disabled = false
      lockFields(false)
      say(draft === undefined ? 'New draft.' : `Opened. Revision ${draft.revision}.`)
    } catch {
      if (view !== current) return
      view.phase = 'failed'
      say('', 'This draft could not be opened. Reload it to try again.')
      screen.reload.focus()
    }
  }

  const open = () => {
    current = { editor: openEditor(drafts, screen.draft.value, newKey), phase: 'loading' }
    screen.title.value = ''
    screen.body.value = ''
    return load(current)
  }

  const refuse = (message: string, next: Control) => {
    screen.retry.hidden = next !== screen.retry
    say('', message)
    next.focus()
  }

  const save = async () => {
    const view = current
    if (view?.phase !== 'ready') return
    view.phase = 'saving'
    // Typing during a save would leave text on screen that was neither saved nor marked as unsaved.
    lockFields(true)
    say('Saving…')
    try {
      const result = await view.editor.save(screen.title.value, screen.body.value)
      if (view !== current) return
      if (result === 'not allowed') return refuse('You may not save this draft. Your text is still here.', screen.retry)
      if (result === 'changed elsewhere') return refuse('This draft changed elsewhere. Reload it to see the latest.', screen.reload)
      if (result === 'not valid') return refuse('This draft needs a title of up to 200 characters.', screen.title)
      say('Saved.')
      // Focus must not stay on a button that is about to disappear.
      if (!screen.retry.hidden) screen.save.focus()
      screen.retry.hidden = true
    } catch {
      if (view === current) refuse('No answer. Your draft may or may not be saved. Try again.', screen.retry)
    } finally {
      view.phase = 'ready'
      if (view === current) lockFields(false)
    }
  }

  const edited = () => {
    if (current?.phase !== 'ready') return
    screen.retry.hidden = true
    say('Not saved yet.')
  }
  screen.draft.addEventListener('change', open)
  screen.title.addEventListener('input', edited)
  screen.body.addEventListener('input', edited)
  screen.save.addEventListener('click', save)
  screen.retry.addEventListener('click', save)
  screen.reload.addEventListener('click', () => {
    if (current?.phase === 'failed' || current?.phase === 'ready') return load(current)
    return undefined
  })
  return open()
}

/** The drafts operations over HTTP. No answer, or one that makes no sense, throws. */
function remoteDrafts(account: string): Drafts {
  const ask = async (path: string, init?: { method: string; body: string }): Promise<unknown> => {
    const response = await fetch(`${path}?as=${encodeURIComponent(account)}`, init)
    if (!response.ok) throw new Error(`the server answered ${response.status}`)
    return response.json()
  }
  return {
    saveDraft: async (input) => readResult(await ask('/save', { method: 'POST', body: JSON.stringify(input) }), input.expectedRevision),
    loadDraft: async (draftId) => readDraft(await ask(`/drafts/${encodeURIComponent(draftId)}`), draftId),
  }
}

/** The page loads no packages. Validate the complete wire shape before updating the editor. */
const hasFields = (value: unknown, ...fields: string[]): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
  && Object.keys(value).length === fields.length && fields.every((key) => Object.hasOwn(value, key))

const isRevision = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

function readDraft(answer: unknown, requestedId: string): Draft | undefined {
  if (answer === null) return undefined
  if (hasFields(answer, 'draftId', 'revision', 'title', 'body')) {
    const { draftId, revision, title, body } = answer
    if (draftId === requestedId && isRevision(revision) && revision > 0 && typeof title === 'string' && typeof body === 'string') {
      return { draftId, revision, title, body }
    }
  }
  throw new Error('the server sent something that is not a draft')
}

const isIssue = (value: unknown): value is { path: string; message: string } =>
  hasFields(value, 'path', 'message') && typeof value['path'] === 'string' && typeof value['message'] === 'string'

function readResult(answer: unknown, expectedRevision: number): SaveDraftResult {
  if (hasFields(answer, 'ok', 'revision') && answer['ok'] === true) {
    const { revision } = answer
    if (isRevision(revision) && revision === expectedRevision + 1) return { ok: true, revision }
  }
  if (hasFields(answer, 'ok', 'error') && answer['ok'] === false) {
    const { error } = answer
    if (hasFields(error, 'code') && (error['code'] === 'denied' || error['code'] === 'operation_conflict')) {
      return { ok: false, error: { code: error['code'] } }
    }
    if (hasFields(error, 'code', 'issues') && error['code'] === 'invalid_payload') {
      const { issues } = error
      if (Array.isArray(issues) && issues.length > 0 && issues.every(isIssue)) {
        return { ok: false, error: { code: 'invalid_payload', issues } }
      }
    }
    if (hasFields(error, 'code', 'currentRevision') && error['code'] === 'stale_revision' && isRevision(error['currentRevision'])) {
      return { ok: false, error: { code: 'stale_revision', currentRevision: error['currentRevision'] } }
    }
  }
  throw new Error('the server sent something that is not a save result')
}
