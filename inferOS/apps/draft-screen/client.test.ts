import { afterEach, expect, it, vi } from 'vitest'
import { startScreen } from './client.ts'

// Only the interface the controller uses. Tab order and accessible names need a browser.
function fixture() {
  let focused = ''
  const control = (name: string, value = '') => {
    const listeners = new Map<string, () => void | Promise<void>>()
    return {
      value, hidden: false, disabled: false, readOnly: false,
      focus() { focused = name },
      addEventListener(event: string, run: () => void | Promise<void>) {
        listeners.set(event, run)
      },
      async fire(event = 'click') {
        const listener = listeners.get(event)
        if (!listener) throw new Error(`no ${event} binding for ${name}`)
        this.focus()
        await listener()
      },
    }
  }
  const screen = {
    draft: control('Draft', 'D-17'), title: control('Title'), body: control('Body'),
    save: control('Save'), retry: control('Try again'), reload: control('Reload draft'),
    alert: { textContent: '' }, status: { textContent: '' },
  }
  const request = vi.fn<(_url: string, _init?: { method: string; body: string }) => Promise<Response>>()
  vi.stubGlobal('fetch', request)
  const answer = (value: unknown) => request.mockResolvedValueOnce(Response.json(value))
  const open = (value: unknown = null) => {
    answer(value)
    return startScreen(screen, 'ada', 'op-42')
  }
  return { screen, request, answer, open, focused: () => focused }
}

afterEach(() => { vi.unstubAllGlobals() })

const stored = { draftId: 'D-17', revision: 1, title: 'Notes', body: 'one' }

it('retains the save ID through a lost reply, denial, restoration and successful retry', async () => {
  const { screen, request, answer, open, focused } = fixture()
  await open()
  expect(request.mock.calls[0]?.[0]).toBe('/drafts/D-17?as=ada')
  expect(screen.status.textContent).toBe('New draft.')
  screen.title.value = 'Notes'
  screen.body.value = 'one'
  await screen.body.fire('input')
  expect(screen.status.textContent).toBe('Not saved yet.')

  request.mockRejectedValueOnce(new Error('lost answer'))
  await screen.save.fire()
  const first = request.mock.calls[1]
  expect(first).toEqual(['/save?as=ada', { method: 'POST', body: JSON.stringify({
    draftId: 'D-17', expectedRevision: 0, operationKey: 'op-42', title: 'Notes', body: 'one',
  }) }])
  expect(screen.status.textContent).toBe('')
  expect(screen.alert.textContent).toContain('No answer.')
  expect(screen.retry.hidden).toBe(false)
  expect(focused()).toBe('Try again')

  answer({ ok: false, error: { code: 'denied' } })
  await screen.retry.fire()
  expect(screen.alert.textContent).toContain('You may not save')
  expect(screen.body.value).toBe('one')
  expect(focused()).toBe('Try again')
  answer({ ok: true, revision: 1 })
  await screen.retry.fire()
  expect(request.mock.calls.slice(2)).toEqual([first, first])
  expect(screen.status.textContent).toBe('Saved.')
  expect(screen.alert.textContent).toBe('')
  expect(screen.retry.hidden).toBe(true)
  expect(focused()).toBe('Save')

  answer(stored)
  await screen.reload.fire()
  screen.title.value = 'Edited'
  await screen.title.fire('input')
  answer({ ok: true, revision: 2 })
  await screen.save.fire()
  const next = request.mock.calls.at(-1)?.[1]?.body
  expect(next).toContain('"expectedRevision":1')
  expect(next).not.toContain('op-42')
  expect(focused()).toBe('Save')
})

it.each([
  { ...stored, draftId: 'D-18' }, { ...stored, revision: 0 }, { ...stored, revision: 1.5 },
  { ...stored, label: 'unexpected' }, { ...stored, body: null },
])('keeps a malformed load locked until a valid reload (%#)', async (bad) => {
  const { screen, request, open, answer, focused } = fixture()
  await open(bad)
  expect(screen.alert.textContent).toContain('could not be opened')
  expect(screen.save.disabled).toBe(true)
  expect(screen.title.readOnly).toBe(true)
  expect(screen.body.readOnly).toBe(true)
  expect(focused()).toBe('Reload draft')
  await screen.save.fire()
  await screen.retry.fire()
  expect(request).toHaveBeenCalledTimes(1)
  answer(stored)
  await screen.reload.fire()
  expect(screen.status.textContent).toBe('Opened. Revision 1.')
  expect(screen.save.disabled).toBe(false)
  expect(screen.title.readOnly).toBe(false)
  expect(screen.title.value).toBe('Notes')
  expect(screen.alert.textContent).toBe('')
})

it('prevents resubmitting a previous edit after a failed reload', async () => {
  const { screen, request, open, focused } = fixture()
  await open(stored)
  screen.title.value = 'Unsaved'
  request.mockRejectedValueOnce(new Error('lost reply'))
  await screen.save.fire()
  request.mockResolvedValueOnce(new Response(null, { status: 500 }))
  await screen.reload.fire()
  expect(focused()).toBe('Reload draft')
  expect(screen.title.value).toBe('Unsaved')
  expect(screen.retry.hidden).toBe(true)
  expect(screen.save.disabled).toBe(true)
  await screen.save.fire()
  expect(request).toHaveBeenCalledTimes(3)
})

it('keeps the current draft when the previous load answers late', async () => {
  const { screen, request, answer, focused } = fixture()
  const pending = Promise.withResolvers<void>()
  request.mockReturnValueOnce(pending.promise.then(() => Response.json(stored)))
  const opening = startScreen(screen, 'ada')
  screen.draft.value = 'D-18'
  answer({ ...stored, draftId: 'D-18', title: 'Visit', revision: 2 })
  await screen.draft.fire('change')
  pending.resolve()
  await opening
  expect(screen.title.value).toBe('Visit')
  expect(screen.status.textContent).toBe('Opened. Revision 2.')
  expect(focused()).toBe('Draft')
})

it('sends once while saving and ignores a late response after switching drafts', async () => {
  const { screen, request, answer, open, focused } = fixture()
  await open()
  screen.title.value = 'Notes'
  const pending = Promise.withResolvers<void>()
  request.mockReturnValueOnce(pending.promise.then(() => Response.json({ ok: true, revision: 1 })))
  const saving = screen.save.fire()
  await screen.save.fire()
  expect(screen.title.readOnly).toBe(true)
  expect(request).toHaveBeenCalledTimes(2)
  screen.draft.value = 'D-18'
  answer(null)
  await screen.draft.fire('change')
  pending.resolve()
  await saving
  expect(screen.title.value).toBe('')
  expect(screen.status.textContent).toBe('New draft.')
  expect(focused()).toBe('Draft')
})

it.each([
  { ok: true, revision: 0 }, { ok: true, revision: 2 }, { ok: true, revision: 1, extra: true },
  { ok: false, error: { code: 'invalid_payload', issues: [{ path: 'title' }] } },
  { ok: false, error: { code: 'stale_revision', currentRevision: -1 } },
])('treats an invalid answer as unconfirmed and retries the same operation (%#)', async (bad) => {
  const { screen, request, answer, open } = fixture()
  await open()
  screen.title.value = 'First'
  answer(bad)
  await screen.save.fire()
  expect(screen.alert.textContent).toContain('No answer.')
  answer({ ok: true, revision: 1 })
  await screen.retry.fire()
  expect(request.mock.calls[2]).toEqual(request.mock.calls[1])
  expect(screen.status.textContent).toBe('Saved.')
})

it('focuses Title for an invalid edit and Reload draft for a stale one', async () => {
  const { screen, answer, open, focused } = fixture()
  await open()
  answer({ ok: false, error: { code: 'invalid_payload', issues: [{ path: 'title', message: 'Missing title' }] } })
  await screen.save.fire()
  expect(screen.alert.textContent).toContain('needs a title')
  expect(focused()).toBe('Title')
  screen.title.value = 'Fixed'
  await screen.title.fire('input')
  answer({ ok: false, error: { code: 'stale_revision', currentRevision: 1 } })
  await screen.save.fire()
  expect(screen.alert.textContent).toContain('changed elsewhere')
  expect(focused()).toBe('Reload draft')
  answer(stored)
  await screen.reload.fire()
  expect(screen.status.textContent).toBe('Opened. Revision 1.')
  expect(focused()).toBe('Reload draft')
})
