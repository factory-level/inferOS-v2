import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { claudeCatalog } from '../../infra/host-clients/claude.ts'
import { installDoubles, MODEL } from '../../infra/host-clients/client-double.ts'
import { codexCatalog } from '../../infra/host-clients/codex.ts'
import type { Action, Counter } from '../../infra/host-clients/counter.ts'
import { acceptControl, acceptRequest, type Client, readHostState } from '../workshop-picker/selection.ts'
import { createSession } from '../workshop-picker/session.ts'
import { openCounterSession } from './counter-session.ts'
import { createWorkshopRun } from './workshop-run.ts'

// One request from the picker to the client's process and back. Everything is real except the two client
// programs, the page around the picker and the Gadget, which only records what was applied.
vi.mock(import('./workshop-run.ts'), { spy: true })
// Each test starts several programs, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
const doubles = installDoubles()
let stop: AbortController

beforeEach(() => {
  doubles.reset()
  stop = new AbortController()
  for (const [name, value] of Object.entries({ PATH: doubles.bin, HOME: doubles.home, TMPDIR: doubles.scratch, WORKSHOP_ENVIRONMENT: 'test' })) {
    vi.stubEnv(name, value)
  }
})
afterEach(() => {
  stop.abort()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})
afterAll(doubles.remove)

const origin = 'http://127.0.0.1:4000'

/** One chat with its own picker and run. The driver below does what the host demo does, without a browser. */
async function openChat(client: Client, name = 'one') {
  const [codex, claude] = await Promise.all([codexCatalog(stop.signal), claudeCatalog(stop.signal)])
  const stateFor = (accountGeneration: number) => readHostState({
    binding: { origin, runId: `run-${name}`, owner: 'fake-ada', workspace: `space-${name}`, conversation: `chat-${name}`, accountGeneration },
    catalogs: [{ client: 'codex', availability: 'available', ...codex.offer }, { client: 'claude', availability: 'available', ...claude.offer }],
  })
  const host = stateFor(1)
  let ids = 0
  const picker = createSession(host, { pageOrigin: origin, newId: () => `${name}-${++ids}` })
  picker.choose({ client })
  picker.choose({ model: MODEL[client].id })
  picker.choose({ effort: 'high' })

  const press = (action: Action) => {
    expect(picker.ask(action)).toBe('asked')
    const request = acceptRequest(picker.read(), host)
    expect(picker.claim(request.requestId)).toBe(true)
    return request
  }
  const first = press('create')
  const turn = await { codex, claude }[client].start(first.selection)
  const commits: [Action, Counter][] = []
  const phases: string[] = []
  const session = openCounterSession({
    origin, owner: first.binding.owner, workspace: first.binding.workspace, worktreeId: `worktree-${name}`, runId: first.binding.runId, turn,
    commit: async (action, design) => void commits.push([action, design]),
    update: (phase) => void phases.push(phase),
  })
  return { picker, press, first, turn, session, commits, phases, host, stateFor }
}

const promptsFor = (client: Client) => doubles.prompts().filter((prompt) => prompt.client === client)
const waitForPrompt = (client: Client) => vi.waitFor(() => expect(promptsFor(client)).toHaveLength(1), 20_000)

describe.each(['codex', 'claude'] as const)('a request for %s', (client) => {
  const { id: model, resolved } = MODEL[client]
  const other = client === 'codex' ? 'claude' : 'codex'

  it('keeps its model and effort at every step, and one receipt for each action across a reconnection', async () => {
    const chat = await openChat(client)
    const created = chat.session.perform('create')
    await vi.waitFor(() => expect(chat.phases).toContain('generating'), 20_000)
    chat.session.disconnect()
    await waitForPrompt(client)
    chat.session.reconnect()
    const design = await created
    expect(await chat.session.perform('create')).toBe(design)
    expect(chat.picker.report(chat.first.requestId, { state: 'done', resolved: chat.turn.selected.resolved })).toBe(true)
    const second = chat.press('edit')
    expect(second).toMatchObject({ selection: { client, model, effort: 'high' }, startsNewSession: false })
    const edited = await chat.session.perform('edit')

    expect(chat.first).toMatchObject({ selection: { client, model, effort: 'high' }, startsNewSession: true })
    const bindings = vi.mocked(createWorkshopRun).mock.calls.map(([options]) => options.binding)
    const approved = { origin, owner: 'fake-ada', workspace: 'space-one', worktreeId: 'worktree-one', provider: client, model, effort: 'high' }
    expect(bindings).toMatchObject([{ ...approved, runId: 'run-one', sessionRef: null }, { ...approved, runId: 'run-one.edit' }])
    expect(bindings[1]?.sessionRef).toMatch(/^counter-/)
    expect(doubles.prompts()).toEqual([{ client, model: resolved, effort: 'high' }, { client, model: resolved, effort: 'high' }])
    expect(chat.commits).toEqual([['create', design], ['edit', edited]])
    expect([design.increment, edited.increment]).toEqual([1, 2])
    expect(chat.picker.view()?.run).toMatchObject({ state: 'running', request: { requestId: second.requestId } })
  })

  it('ends with no receipt when the person presses Stop', async () => {
    const chat = await openChat(client)
    doubles.configure({ turn: 'hold' })
    const stopped = expect(chat.session.perform('create')).rejects.toThrow(/^cancelled: .*Nothing was changed\.$/)
    await waitForPrompt(client)
    chat.picker.control('stop')
    expect(acceptControl(chat.picker.readControl())).toEqual({ requestId: chat.first.requestId, action: 'stop' })
    chat.session.stop()
    await stopped
    chat.picker.report(chat.first.requestId, { state: 'failed', code: 'stopped' })
    expect(chat.picker.view()).toMatchObject({ canResume: false, run: { state: 'failed', code: 'stopped' } })
    await expect(chat.session.perform('edit')).rejects.toThrow(/^cancelled/)
    expect(chat.commits).toEqual([])
    expect(promptsFor(other)).toEqual([])
  })

  it.each(['signed-out', 'second'] as const)('stops before the edit when the account is %s, and keeps the first receipt', async (account) => {
    const chat = await openChat(client)
    await chat.session.perform('create')
    chat.picker.report(chat.first.requestId, { state: 'done' })
    const second = chat.press('edit')
    doubles.configure({ account })
    await expect(chat.session.perform('edit')).rejects.toThrow('client_failed: sign in on the host. Nothing was changed.')
    chat.picker.report(second.requestId, { state: 'failed', code: 'sign-in-required' })
    expect(chat.commits.map(([action]) => action)).toEqual(['create'])
    expect(doubles.prompts()).toHaveLength(1)

    // The host signs in again and says so. Nothing chosen or asked before counts any more.
    const next = chat.stateFor(2)
    chat.picker.update(next)
    expect(chat.picker.view()).toMatchObject({ result: 'no-client', notice: 'account-changed', canResume: false })
    expect(() => acceptRequest(second, next)).toThrow('another binding')
  })
})

it('keeps two chats with different clients apart when one is stopped', async () => {
  const [codex, claude] = await Promise.all([openChat('codex', 'one'), openChat('claude', 'two')])
  doubles.configure({ turn: 'hold' })
  const stopped = expect(codex.session.perform('create')).rejects.toThrow(/^cancelled/)
  await waitForPrompt('codex')
  doubles.configure({})
  codex.session.stop()
  await stopped
  await claude.session.perform('create')
  await claude.session.perform('edit')
  expect([codex.commits.length, claude.commits.length]).toEqual([0, 2])
  expect(doubles.prompts().map(({ client }) => client)).toEqual(['codex', 'claude', 'claude'])
})
