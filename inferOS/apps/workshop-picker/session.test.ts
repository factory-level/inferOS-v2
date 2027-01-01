import { expect, it } from 'vitest'
import { binding, claude, codex, hostState } from './fixture.ts'
import { createSession } from './session.ts'

const pick = { client: 'codex', model: 'c-latest', effort: 'high' } as const
const other = { client: 'claude', model: 'a-large', effort: 'max' } as const

function open(savedDefault?: unknown) {
  let ids = 0
  const newId = () => {
    ids += 1
    return `r-${ids}`
  }
  return createSession(hostState(), { pageOrigin: binding.origin, savedDefault, newId })
}
function choose(session: ReturnType<typeof open>, { client, model, effort }: typeof pick | typeof other = pick) {
  session.choose({ client })
  session.choose({ model })
  session.choose({ effort })
}

it('pins one request, returns it until it is claimed, and lets it be claimed once', () => {
  const session = open()
  choose(session)
  expect(session.read()).toBeNull()
  expect(session.ask('create')).toBe('asked')
  expect(session.ask('create')).toBe('busy')
  const request = { requestId: 'r-1', binding, selection: pick, action: 'create', startsNewSession: true }
  expect(session.read()).toEqual(request)
  expect(session.read()).toEqual(request)
  expect(session.claim('r-2')).toBe(false)
  expect(session.claim('r-1')).toBe(true)
  expect(session.claim('r-1')).toBe(false)
  expect(session.read()).toBeNull()
  expect(session.ask('edit')).toBe('busy')
  // The next choice does not change the run in progress.
  session.choose({ effort: 'low' })
  expect(session.view()?.run?.request.selection).toEqual(pick)
  expect(session.report('r-1', { state: 'done', resolved: 'c-5.1' })).toBe(true)
  expect(session.view()?.run).toMatchObject({ state: 'done', resolved: 'c-5.1' })
  expect(session.report('r-1', { state: 'running' })).toBe(false)
})

it.each([
  ['chat', hostState({ conversation: 'chat-2' })],
  ['run', hostState({ runId: 'run-2' })],
  ['workspace', hostState({ workspace: 'space-2' })],
  ['owner', hostState({ owner: 'owner-2' })],
  ['account', hostState({ accountGeneration: 2 })],
  ['catalog', hostState({}, [{ ...codex, exhausted: true }, claude])],
])('withdraws an unclaimed request when the %s changes', (_name, next) => {
  const session = open()
  choose(session)
  session.ask('create')
  session.update(next)
  expect(session.read()).toBeNull()
  expect(session.claim('r-1')).toBe(false)
  session.update(hostState())
  expect(session.read()).toBeNull()
  expect(session.claim('r-1')).toBe(false)
})

it('keeps an unclaimed request when the host only refreshes the same state', () => {
  const session = open()
  choose(session)
  session.ask('create')
  session.update(hostState())
  expect(session.read()?.requestId).toBe('r-1')
})

it('withdraws an unclaimed request when the selection changes', () => {
  const session = open()
  choose(session)
  session.ask('create')
  session.choose({ effort: 'low' })
  expect(session.claim('r-1')).toBe(false)
  expect(session.view()?.notice).toBe('withdrawn')
})

it('keeps the selection and run of each chat apart', () => {
  const session = open()
  choose(session)
  session.ask('create')
  session.claim('r-1')
  session.update(hostState({ conversation: 'chat-2' }))
  expect(session.view()).toMatchObject({ result: 'no-client', run: undefined })
  choose(session, other)
  expect(session.ask('create')).toBe('asked')
  expect(session.claim('r-2')).toBe(true)
  // The first chat finishes while the second is shown.
  expect(session.report('r-1', { state: 'done' })).toBe(true)
  expect(session.view()?.run).toMatchObject({ state: 'running', request: { selection: other } })
  session.update(hostState())
  expect(session.view()).toMatchObject({ result: pick, run: { state: 'done' } })
  // The same chat ID in another workspace is another chat.
  session.update(hostState({ workspace: 'space-2' }))
  expect(session.view()).toMatchObject({ result: 'no-client', run: undefined })
})

it('clears a selection made under another account, in every chat', () => {
  const session = open()
  choose(session)
  session.update(hostState({ conversation: 'chat-2' }))
  choose(session, other)
  session.update(hostState({ conversation: 'chat-2', accountGeneration: 2 }))
  expect(session.view()).toMatchObject({ result: 'no-client', notice: 'account-changed' })
  session.update(hostState({ accountGeneration: 2 }))
  expect(session.view()).toMatchObject({ result: 'no-client', notice: 'account-changed' })
})

it('starts a new session after a change of client or account, and not otherwise', () => {
  const session = open()
  const startsNew = (host = hostState(), selection: typeof pick | typeof other = pick) => {
    session.update(host)
    choose(session, selection)
    session.ask('edit')
    const request = session.read()
    if (request === null) throw new Error('there is no request')
    session.claim(request.requestId)
    session.report(request.requestId, { state: 'done' })
    return request.startsNewSession
  }
  expect(startsNew()).toBe(true)
  expect(startsNew()).toBe(false)
  expect(startsNew(hostState(), other)).toBe(true)
  expect(startsNew()).toBe(true)
  expect(startsNew(hostState({ accountGeneration: 2 }))).toBe(true)
})

it('never picks a replacement', () => {
  const session = open()
  choose(session)
  session.choose({ model: 'c-mini' })
  expect(session.view()?.choice).toEqual({ client: 'codex', model: 'c-mini', effort: '' })
  session.choose({ client: 'claude' })
  expect(session.view()?.choice).toEqual({ client: 'claude', model: '', effort: '' })
  choose(session)
  session.update(hostState({}, [{ ...codex, choices: [{ id: 'c-mini', efforts: ['high'] }] }, claude]))
  expect(session.view()).toMatchObject({ choice: pick, result: 'model-unavailable' })
  expect(session.ask('create')).toBe('model-unavailable')
  expect(session.read()).toBeNull()
})

it('uses a default in new chats of the same owner and account only', () => {
  const session = open()
  session.saveDefault()
  expect(session.savedDefault()).toBeNull()
  choose(session)
  session.saveDefault()
  const saved = { origin: binding.origin, owner: 'owner-1', accountGeneration: 1, selection: pick }
  expect(session.savedDefault()).toEqual(saved)
  session.update(hostState({ conversation: 'chat-2' }))
  expect(session.view()).toMatchObject({ result: pick, fromDefault: true })
  session.update(hostState({ owner: 'owner-2' }))
  expect(session.view()).toMatchObject({ result: 'no-client', notice: undefined })
  expect(session.savedDefault()).toBeNull()

  expect(open(saved).view()).toMatchObject({ result: pick, fromDefault: true })
  expect(open({ ...saved, accountGeneration: 0 }).view()).toMatchObject({ result: 'no-client', notice: 'default-stale' })
  expect(() => open({ ...saved, selection: null })).toThrow('selection')
})

it('locks after host state that is not valid, until valid state arrives', () => {
  const session = open()
  choose(session)
  session.ask('create')
  expect(() => session.update({ ...hostState(), catalogs: [] })).toThrow('catalogs')
  expect(session.view()).toBeUndefined()
  expect(session.ask('create')).toBe('disconnected')
  expect(session.claim('r-1')).toBe(false)
  expect(() => session.update(hostState({ origin: 'http://127.0.0.1:2' }))).toThrow('not the origin of this page')
  expect(session.view()).toBeUndefined()
  session.update(hostState())
  expect(session.view()).toMatchObject({ result: pick, run: undefined })
})

it('refuses a resolved name that is not one line, and keeps the run as it was', () => {
  const session = open()
  choose(session)
  session.ask('create')
  session.claim('r-1')
  expect(() => session.report('r-1', { state: 'done', resolved: 'a\nb' })).toThrow('not a name')
  expect(session.view()?.run?.state).toBe('running')
})
