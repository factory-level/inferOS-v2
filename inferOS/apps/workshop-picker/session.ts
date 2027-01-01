import { checkChoice, findModel, isName, readHostState, readSavedDefault, sameBinding, sameSelection } from './selection.ts'
import type { Binding, Catalog, Choice, ControlAction, CounterAction, HostState, ModelChoice, PickerControl, PickerRequest, Problem, SavedDefault, Selection } from './selection.ts'

const FAILURES = ['sign-in-required', 'unavailable', 'quota-exhausted', 'model-rejected', 'stopped', 'no-answer'] as const
export type Failure = (typeof FAILURES)[number]

/** What the host may say about a run it claimed. Codes only, so no provider text reaches the page. */
export type RunReport =
  /** `stopFailed` says that a stop the host took did not work and the run goes on. */
  | { state: 'running'; resolved?: string; stopFailed?: boolean }
  | { state: 'done'; resolved?: string }
  /** `resumable` only if the host can continue this same session. Without it no Resume is offered. */
  | { state: 'failed'; code: Failure; resumable?: boolean }

export type Notice =
  | 'account-changed' | 'default-stale' | 'withdrawn' | 'default-saved' | 'cancelled' | 'finished-first' | 'reconnected'

/** Where a press of Reconnect has got to. */
export type Reconnection = { state: 'idle' | 'asked' | 'claimed' } | { state: 'failed'; code: Failure }

interface Run {
  request: PickerRequest
  state: 'requested' | 'running' | 'done' | 'failed'
  resolved?: string
  code?: Failure
  /** The person has moved on since it failed, so its message can go. */
  seen?: boolean
  resumable?: boolean
  stopFailed?: boolean
  /** A press of Stop or Resume that is not resolved yet. `claimed` once the host has read it. */
  control?: { action: 'stop' | 'resume'; claimed: boolean } | undefined
}

interface Chat {
  binding: Binding
  choice: Choice
  fromDefault: boolean
  notice?: Notice | undefined
  run?: Run | undefined
  /** The settings of the last claimed run on this account. */
  lastSelection?: Selection | undefined
}

export interface SessionView {
  catalogs: Catalog[]
  accountGeneration: string | number
  choice: Choice
  /** The catalog's entry for the chosen model, if it has one. */
  model: ModelChoice | undefined
  result: Selection | Problem
  fromDefault: boolean
  /** The choices made so far already differ from those of the last run, so its thread ends. */
  leavesSession: boolean
  canStop: boolean
  canResume: boolean
  notice: Notice | undefined
  run: Readonly<Run> | undefined
}

export interface Session {
  /** `undefined` after an update that was not valid, until a valid one arrives. */
  view(): SessionView | undefined
  choose(change: Partial<Choice>): void
  saveDefault(): void
  ask(action: CounterAction): 'asked' | 'busy' | 'disconnected' | Problem
  /** `unavailable` if there is nothing to stop or resume. */
  control(action: ControlAction): 'asked' | 'unavailable' | 'disconnected'
  /** Known even while `view()` is undefined, because that is when it matters most. */
  reconnection(): Reconnection
  read(): PickerRequest | null
  /** Each press once. A stop is handed over even if its chat is no longer shown. */
  readControl(): PickerControl | null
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

function readCode(code: Failure): Failure {
  if (!FAILURES.includes(code)) throw new TypeError('workshop-picker: unknown failure code')
  return code
}

const nothing: Choice = { client: '', model: '', effort: '' }
const chatKey = (b: Binding) => JSON.stringify([b.origin, b.owner, b.workspace, b.conversation])
const ownerKey = (b: { origin: string; owner: string }) => JSON.stringify([b.origin, b.owner])

/** Whether what is chosen so far rules out going on with `last`. A choice not made yet does not. */
const leaves = (last: Selection | undefined, { client, model, effort }: Choice) => last !== undefined && client !== ''
  && (client !== last.client || (model !== '' && model !== last.model) || (effort !== '' && effort !== last.effort))

const isResuming = (run: Run | undefined) => run?.control?.action === 'resume' && !run.control.claimed
const isBusy = (run: Run | undefined) => run?.state === 'requested' || run?.state === 'running' || isResuming(run)

/** A resumed run keeps its settings, so they must still be chosen, offered and on the same account. */
function mayResume({ binding, choice, run }: Chat, catalogs: Catalog[]): boolean {
  return run?.state === 'failed' && run.resumable === true && sameBinding(run.request.binding, binding)
    && sameSelection(run.request.selection, choice) && typeof checkChoice(catalogs, choice) === 'object'
}

/** The state of every chat shown in this picker. One chat is current, and the others keep their own runs. */
export function createSession(host: unknown, { pageOrigin, savedDefault, newId }: SessionOptions): Session {
  const chats = new Map<string, Chat>()
  const defaults = new Map<string, SavedDefault>()
  if (savedDefault !== undefined && savedDefault !== null) {
    const saved = readSavedDefault(savedDefault)
    defaults.set(ownerKey(saved), saved)
  }
  let current: { chat: Chat; catalogs: Catalog[] } | undefined
  let reconnection: Reconnection = { state: 'idle' }
  let reconnectId = ''

  /** A request nobody claimed must not start later under other settings. */
  const withdraw = (chat: Chat, notice: Notice = 'withdrawn') => {
    if (chat.run?.state === 'requested') chat.run = undefined
    else if (chat.run !== undefined && isResuming(chat.run)) chat.run.control = undefined
    else return
    chat.notice = notice
  }

  const reconnected = (chat: Chat | undefined) => {
    reconnection = { state: 'idle' }
    // News about the account or a dropped request matters more.
    if (chat !== undefined && (chat.notice === undefined || chat.notice === 'default-saved')) chat.notice = 'reconnected'
  }

  const open = (binding: Binding): Chat => {
    const known = chats.get(chatKey(binding))
    if (known !== undefined) {
      if (known.binding.accountGeneration !== binding.accountGeneration) {
        known.choice = nothing
        known.fromDefault = false
        known.notice = 'account-changed'
        known.lastSelection = undefined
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
      if (reconnection.state === 'claimed') reconnection = { state: 'failed', code: 'unavailable' }
      throw error
    }
    if (previous !== undefined && !sameBinding(previous.binding, state.binding)) withdraw(previous)
    const chat = open(state.binding)
    if (chat.run?.state === 'requested' && typeof checkChoice(state.catalogs, chat.run.request.selection) === 'string') withdraw(chat)
    if (isResuming(chat.run) && !mayResume(chat, state.catalogs)) withdraw(chat)
    current = { chat, catalogs: state.catalogs }
    if (reconnection.state === 'claimed' || reconnection.state === 'failed') reconnected(chat)
  }

  update(host)
  return {
    update,
    view() {
      if (current === undefined) return undefined
      const { chat, catalogs } = current
      const { choice, fromDefault, notice, run, lastSelection } = chat
      return {
        catalogs, choice, fromDefault, notice, run, accountGeneration: chat.binding.accountGeneration,
        model: findModel(catalogs, choice),
        result: checkChoice(catalogs, choice),
        leavesSession: leaves(lastSelection, choice),
        canStop: isBusy(run) && run?.control?.action !== 'stop',
        canResume: mayResume(chat, catalogs) && !isResuming(run),
      }
    },
    choose(change) {
      if (current === undefined) return
      const { chat, catalogs } = current
      chat.notice = undefined
      if (reconnection.state === 'failed') reconnection = { state: 'idle' }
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
      if (isBusy(chat.run)) return 'busy'
      const selection = checkChoice(catalogs, chat.choice)
      if (typeof selection === 'string') return selection
      chat.notice = undefined
      chat.run = {
        state: 'requested',
        request: {
          requestId: newId(), binding: { ...chat.binding }, selection, action,
          startsNewSession: chat.lastSelection === undefined || leaves(chat.lastSelection, selection),
        },
      }
      return 'asked'
    },
    control(action) {
      if (action === 'reconnect') {
        if (reconnection.state === 'asked' || reconnection.state === 'claimed') return 'asked'
        reconnectId = newId()
        reconnection = { state: 'asked' }
        return 'asked'
      }
      if (current === undefined) return 'disconnected'
      const { chat, catalogs } = current
      const { run } = chat
      if (run === undefined) return 'unavailable'
      if (action === 'resume') {
        if (isResuming(run)) return 'asked'
        if (!mayResume(chat, catalogs)) return 'unavailable'
      } else if (run.state !== 'running') {
        if (!isBusy(run)) return 'unavailable'
        // The host has not taken it, so there is nothing for the host to stop.
        withdraw(chat, 'cancelled')
        return 'asked'
      } else if (run.control?.action === 'stop') {
        return 'asked'
      }
      chat.notice = undefined
      run.stopFailed = false
      run.control = { action, claimed: false }
      return 'asked'
    },
    reconnection: () => reconnection,
    readControl() {
      const runs = [...chats.values()].flatMap(({ run }) => run === undefined ? [] : [run])
      const waiting = (action: 'stop' | 'resume') => runs.find(({ control }) => control?.action === action && !control.claimed)
      const run = waiting('stop') ?? waiting('resume')
      if (run?.control !== undefined) {
        const { action } = run.control
        run.control.claimed = true
        if (action === 'resume') {
          run.state = 'running'
          run.resumable = false
        }
        return { requestId: run.request.requestId, action }
      }
      if (reconnection.state !== 'asked') return null
      reconnection = { state: 'claimed' }
      return { requestId: reconnectId, action: 'reconnect' }
    },
    read() {
      const run = current?.chat.run
      return run?.state === 'requested' ? structuredClone(run.request) : null
    },
    claim(requestId) {
      const chat = current?.chat
      if (chat?.run?.state !== 'requested' || chat.run.request.requestId !== requestId) return false
      chat.run.state = 'running'
      chat.lastSelection = chat.run.request.selection
      return true
    },
    report(requestId, report) {
      if (reconnection.state === 'claimed' && requestId === reconnectId) {
        if (report.state === 'failed') reconnection = { state: 'failed', code: readCode(report.code) }
        else if (report.state === 'done') reconnected(current?.chat)
        else if (report.state !== 'running') throw new TypeError('workshop-picker: unknown run state')
        return true
      }
      const chat = [...chats.values()].find(({ run }) => run?.request.requestId === requestId)
      const run = chat?.run
      if (chat === undefined || run?.state !== 'running') return false
      if (report.state === 'failed') {
        run.code = readCode(report.code)
        run.resumable = report.resumable === true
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
      if (report.state === 'running') {
        // Progress answers a resume. It does not answer a stop, which may still be on its way.
        if (run.control?.action === 'resume') run.control = undefined
        else if (run.control?.claimed === true && report.stopFailed === true) {
          run.control = undefined
          run.stopFailed = true
        }
        return true
      }
      // An older notice must not hide how the run ended.
      if (chat.notice === 'default-saved' || chat.notice === 'reconnected') chat.notice = undefined
      if (report.state === 'done' && run.control?.action === 'stop') chat.notice = 'finished-first'
      run.control = undefined
      return true
    },
  }
}
