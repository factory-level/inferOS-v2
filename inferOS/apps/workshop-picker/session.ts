import { checkChoice, findModel, isName, readHostState, readSavedDefault, sameBinding } from './selection.ts'
import type { Binding, Catalog, Choice, CounterAction, HostState, ModelChoice, PickerRequest, Problem, SavedDefault, Selection } from './selection.ts'

const FAILURES = ['sign-in-required', 'unavailable', 'quota-exhausted', 'model-rejected', 'stopped', 'no-answer'] as const
export type Failure = (typeof FAILURES)[number]

/** What the host may say about a run it claimed. Codes only, so no provider text reaches the page. */
export type RunReport =
  | { state: 'running' | 'done'; resolved?: string }
  | { state: 'failed'; code: Failure }

export type Notice = 'account-changed' | 'default-stale' | 'withdrawn' | 'default-saved'

interface Run {
  request: PickerRequest
  state: 'requested' | 'running' | 'done' | 'failed'
  resolved?: string
  code?: Failure
  /** The person has moved on since it failed, so its message can go. */
  seen?: boolean
}

interface Chat {
  binding: Binding
  choice: Choice
  fromDefault: boolean
  notice?: Notice | undefined
  run?: Run | undefined
  /** The client of the last claimed run on this account. */
  lastClient?: string | undefined
}

export interface SessionView {
  catalogs: Catalog[]
  choice: Choice
  /** The catalog's entry for the chosen model, if it has one. */
  model: ModelChoice | undefined
  result: Selection | Problem
  fromDefault: boolean
  switchesClient: boolean
  notice: Notice | undefined
  run: Readonly<Run> | undefined
}

export interface Session {
  /** `undefined` after an update that was not valid, until a valid one arrives. */
  view(): SessionView | undefined
  choose(change: Partial<Choice>): void
  saveDefault(): void
  ask(action: CounterAction): 'asked' | 'busy' | 'disconnected' | Problem
  read(): PickerRequest | null
  claim(requestId: string): boolean
  report(requestId: string, report: RunReport): boolean
  update(host: unknown): void
  savedDefault(): SavedDefault | null
}

export interface SessionOptions {
  pageOrigin: string
  savedDefault?: unknown
  newId: () => string
}

const nothing: Choice = { client: '', model: '', effort: '' }
const chatKey = (b: Binding) => JSON.stringify([b.origin, b.owner, b.workspace, b.conversation])
const ownerKey = (b: { origin: string; owner: string }) => JSON.stringify([b.origin, b.owner])

/** The state of every chat shown in this picker. One chat is current, and the others keep their own runs. */
export function createSession(host: unknown, { pageOrigin, savedDefault, newId }: SessionOptions): Session {
  const chats = new Map<string, Chat>()
  const defaults = new Map<string, SavedDefault>()
  if (savedDefault !== undefined && savedDefault !== null) {
    const saved = readSavedDefault(savedDefault)
    defaults.set(ownerKey(saved), saved)
  }
  let current: { chat: Chat; catalogs: Catalog[] } | undefined

  /** A request nobody claimed must not start later under other settings. */
  const withdraw = (chat: Chat) => {
    if (chat.run?.state !== 'requested') return
    chat.run = undefined
    chat.notice = 'withdrawn'
  }

  const open = (binding: Binding): Chat => {
    const known = chats.get(chatKey(binding))
    if (known !== undefined) {
      if (known.binding.accountGeneration !== binding.accountGeneration) {
        known.choice = nothing
        known.fromDefault = false
        known.notice = 'account-changed'
        known.lastClient = undefined
        if (known.run !== undefined) known.run.seen = true
      }
      known.binding = binding
      return known
    }
    const saved = defaults.get(ownerKey(binding))
    const usable = saved?.accountGeneration === binding.accountGeneration
    const chat: Chat = {
      binding,
      choice: saved !== undefined && usable ? { ...saved.selection } : nothing,
      fromDefault: usable,
      notice: saved !== undefined && !usable ? 'default-stale' : undefined,
    }
    chats.set(chatKey(binding), chat)
    return chat
  }

  const update = (next: unknown) => {
    const previous = current?.chat
    // Until the new state is known to be good, nothing may be asked under the old one.
    current = undefined
    let state: HostState
    try {
      state = readHostState(next)
      if (state.binding.origin !== pageOrigin) throw new Error('workshop-picker: binding.origin is not the origin of this page')
    } catch (error) {
      if (previous !== undefined) withdraw(previous)
      throw error
    }
    if (previous !== undefined && !sameBinding(previous.binding, state.binding)) withdraw(previous)
    const chat = open(state.binding)
    if (chat.run?.state === 'requested' && typeof checkChoice(state.catalogs, chat.run.request.selection) === 'string') withdraw(chat)
    current = { chat, catalogs: state.catalogs }
  }

  update(host)
  return {
    update,
    view() {
      if (current === undefined) return undefined
      const { chat, catalogs } = current
      const { choice, fromDefault, notice, run, lastClient } = chat
      return {
        catalogs, choice, fromDefault, notice, run,
        model: findModel(catalogs, choice),
        result: checkChoice(catalogs, choice),
        switchesClient: lastClient !== undefined && choice.client !== '' && choice.client !== lastClient,
      }
    },
    choose(change) {
      if (current === undefined) return
      const { chat, catalogs } = current
      chat.notice = undefined
      withdraw(chat)
      const next = { ...chat.choice, ...change }
      // A model belongs to one client. Ask again instead of picking a similar one.
      if (next.client !== chat.choice.client) {
        next.model = ''
        next.effort = ''
      } else if (next.model !== chat.choice.model && !findModel(catalogs, next)?.efforts.includes(next.effort)) {
        next.effort = ''
      }
      chat.choice = next
      chat.fromDefault = false
      if (chat.run !== undefined) chat.run.seen = true
    },
    saveDefault() {
      if (current === undefined) return
      const { chat, catalogs } = current
      const selection = checkChoice(catalogs, chat.choice)
      if (typeof selection === 'string') return
      const { origin, owner, accountGeneration } = chat.binding
      defaults.set(ownerKey(chat.binding), { origin, owner, accountGeneration, selection })
      chat.notice = 'default-saved'
      if (chat.run !== undefined) chat.run.seen = true
    },
    savedDefault() {
      const saved = current && defaults.get(ownerKey(current.chat.binding))
      return saved === undefined ? null : structuredClone(saved)
    },
    ask(action) {
      if (current === undefined) return 'disconnected'
      const { chat, catalogs } = current
      if (chat.run?.state === 'requested' || chat.run?.state === 'running') return 'busy'
      const selection = checkChoice(catalogs, chat.choice)
      if (typeof selection === 'string') return selection
      chat.notice = undefined
      chat.run = {
        state: 'requested',
        request: {
          requestId: newId(), binding: { ...chat.binding }, selection, action,
          startsNewSession: chat.lastClient !== selection.client,
        },
      }
      return 'asked'
    },
    read() {
      const run = current?.chat.run
      return run?.state === 'requested' ? structuredClone(run.request) : null
    },
    claim(requestId) {
      const chat = current?.chat
      if (chat?.run?.state !== 'requested' || chat.run.request.requestId !== requestId) return false
      chat.run.state = 'running'
      chat.lastClient = chat.run.request.selection.client
      return true
    },
    report(requestId, report) {
      const chat = [...chats.values()].find(({ run }) => run?.request.requestId === requestId)
      const run = chat?.run
      if (chat === undefined || run?.state !== 'running') return false
      if (report.state === 'failed') {
        if (!FAILURES.includes(report.code)) throw new TypeError('workshop-picker: unknown failure code')
        run.code = report.code
        // Changes made while it ran do not count as having seen the failure.
        run.seen = false
      } else if (report.state === 'running' || report.state === 'done') {
        if (report.resolved !== undefined) {
          if (!isName(report.resolved)) throw new TypeError('workshop-picker: the resolved model is not a name')
          run.resolved = report.resolved
        }
      } else {
        throw new TypeError('workshop-picker: unknown run state')
      }
      run.state = report.state
      // "Saved as your default" must not hide that the run finished.
      if (report.state !== 'running' && chat.notice === 'default-saved') chat.notice = undefined
      return true
    },
  }
}
