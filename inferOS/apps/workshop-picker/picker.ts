import { createSession } from './session.ts'
import type { Failure, Notice, Reconnection, RunReport, SessionView } from './session.ts'
import { readLimits } from './selection.ts'
import type { Client, ControlAction, CounterAction, PickerControl, PickerRequest, Problem, RunLimits, SavedDefault } from './selection.ts'

// Runs in the browser. Like draft-screen, it names what it needs from an element, because the browser's
// own types would be switched on for all of inferOS/.

interface PageEvent {
  stopPropagation(): void
}

export interface PickerElement {
  textContent: string | null
  value: string
  checked: boolean
  hidden: boolean
  setAttribute(name: string, value: string): void
  append(...children: PickerElement[]): void
  replaceChildren(...children: PickerElement[]): void
  addEventListener(event: string, run: (event: PageEvent) => void): void
  attachShadow(options: { mode: 'open' }): PickerShadow
  focus(): void
  remove(): void
}

interface PickerShadow {
  adoptedStyleSheets: PageStyles[]
  append(child: PickerElement): void
  addEventListener(event: string, run: (event: PageEvent) => void): void
}

interface PageStyles {
  replaceSync(css: string): void
}

/** An element already on the page. */
export interface PickerContainer {
  append(child: PickerElement): void
  ownerDocument: {
    location: { origin: string } | null
    defaultView: { CSSStyleSheet: new () => PageStyles } | null
    createElement(tag: string): PickerElement
  }
}

export interface PickerOptions {
  /** See `Binding`. */
  binding: unknown
  /** One `Catalog` for each client. */
  catalogs: unknown
  /**
   * True if any of this is made up. The picker then says so for as long as it is shown. If false, a client
   * may be `available` only when the host has checked that it is signed in with a subscription.
   */
  simulated: boolean
  /** `RunLimits` that the host enforces. Left out, the picker says they are not reported. */
  limits?: unknown
  /** What `savedDefault()` returned earlier. It is not used for another owner, origin or sign-in. */
  savedDefault?: unknown
}

/** Everything in and out is plain data, so a browser driver can pass it along. */
export interface ProviderPicker {
  /** The request waiting for the host, or null. Reading it again returns the same `requestId`. */
  read(): PickerRequest | null
  /** True once per request, and never for one that was withdrawn. Start work only after true. */
  claim(requestId: string): boolean
  /** The next press of Stop, Resume or Reconnect, or null. Each is returned once. See `PickerControl`. */
  readControl(): PickerControl | null
  /** Progress of a claimed request, also for a chat that is not shown now. False if it is not running. */
  report(requestId: string, report: RunReport): boolean
  /** A new chat, run, account or catalog. It throws, and locks the picker, if the state is not valid. */
  update(host: { binding: unknown; catalogs: unknown }): void
  savedDefault(): SavedDefault | null
  dispose(): void
}

const clientNames: Record<Client, string> = { codex: 'Codex', claude: 'Claude Code' }

type Refusal = Problem | 'busy' | 'disconnected'
const problems: Record<Refusal, string> = {
  'no-client': 'Choose an agent.',
  'client-unavailable': 'This agent is not available. Check that it is installed and signed in on this computer, or choose the other agent.',
  'quota-exhausted': 'This agent has used up its limit. Wait for the limit to reset, or choose the other agent.',
  'no-model': 'Choose a model.',
  'model-unavailable': 'This model is not offered now. Choose another model.',
  'no-effort': 'Choose a reasoning effort.',
  'effort-unsupported': 'This model does not offer that effort. Choose another effort.',
  'no-effort-levels': 'This model lists no effort levels, so it cannot be used here. Choose another model.',
  'busy': 'This chat already has a run. Wait for it to finish.',
  'disconnected': 'The picker lost its connection to the host. Reconnect before running anything.',
}

const notices: Record<Notice, string> = {
  'account-changed': 'The signed-in account changed. Choose again for this chat.',
  'default-stale': 'Your default was saved for another sign-in, so it was not used. Choose again.',
  'withdrawn': 'Your last request was not started, because the chat or its settings changed.',
  'default-saved': 'Saved as your default for new chats.',
  'cancelled': 'Cancelled before it reached the agent. Nothing was run.',
  'finished-first': 'The run finished before it could be stopped.',
  'reconnected': 'Reconnected.',
}

const failures: Record<Failure, string> = {
  'sign-in-required': 'The run did not finish. Sign in to the agent on this computer, then try again.',
  'unavailable': 'The run failed because the agent is not available. Check that it is running, then try again.',
  'quota-exhausted': 'The run stopped at the usage limit. Wait for the limit to reset, or choose the other agent.',
  'model-rejected': 'The agent refused this model or effort. Choose another and try again.',
  'stopped': 'The run was stopped. Check the counter before you try again.',
  'no-answer': 'The run gave no clear result, and the counter may have changed. Check it before you try again.',
}

const unavailableControls: Record<'stop' | 'resume', string> = {
  stop: 'Nothing is running in this chat.',
  resume: 'This run cannot be resumed. Start a new one.',
}

// Colors come from the page around it, so it follows that page's light or dark theme.
const css = `
  :host { display: block; font: 14px/1.5 system-ui, sans-serif; color: inherit; }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  section { --line: color-mix(in srgb, currentColor 25%, transparent); --tint: color-mix(in srgb, currentColor 7%, transparent); border: 1px solid var(--line); border-radius: 10px; padding: 16px; max-width: 42rem; container-type: inline-size; }
  h2 { font-size: 16px; line-height: 1.3; margin: 0 0 8px; }
  h3 { font-size: 14px; line-height: 1.3; margin: 0 0 8px; }
  p, dl, dd, fieldset { margin: 0; padding: 0; border: 0; }
  .mode { border: 1px solid var(--line); border-radius: 6px; padding: 6px 10px; margin-bottom: 12px; font-weight: 600; }
  .simulated { border: 1px dashed currentColor; }
  legend, label.field { display: block; font-weight: 600; padding: 0; margin-bottom: 4px; }
  .agents { display: flex; flex-wrap: wrap; gap: 4px 20px; }
  .agents label { display: flex; align-items: center; gap: 8px; min-height: 32px; cursor: pointer; }
  .fields { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 12px 0; }
  select, button { font: inherit; min-height: 36px; border-radius: 6px; max-width: 100%; }
  select { width: 100%; padding: 0 8px; }
  dl { display: grid; grid-template-columns: minmax(8rem, auto) 1fr; gap: 4px 16px; }
  dt { opacity: .8; }
  dd { overflow-wrap: anywhere; }
  .risk { margin: 12px 0 8px; padding: 8px 10px; border-radius: 6px; background: var(--tint); }
  .about { opacity: .8; }
  .run { border-top: 1px solid var(--line); margin-top: 12px; padding-top: 12px; }
  .run .buttons { margin-bottom: 0; }
  .buttons { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }
  button { padding: 0 14px; border: 1px solid color-mix(in srgb, currentColor 50%, transparent); background: transparent; color: inherit; cursor: pointer; }
  .primary { background: color-mix(in srgb, currentColor 12%, transparent); font-weight: 600; }
  button:hover:not([aria-disabled=true]) { background: color-mix(in srgb, currentColor 20%, transparent); }
  button[aria-disabled=true] { opacity: .6; cursor: not-allowed; }
  :focus-visible { outline: 3px solid Highlight; outline-offset: 2px; }
  [role=alert] { font-weight: 600; }
  .messages { min-height: 42px; }
  @container (max-width: 26rem) {
    .fields { grid-template-columns: 1fr; }
    dl { grid-template-columns: 6.5rem 1fr; gap: 4px 12px; }
    button { flex: 1 1 auto; }
  }
`

/** Adds the picker to the end of `container`. It makes no requests and writes nothing outside its own element. */
export function mountProviderPicker(container: PickerContainer, options: PickerOptions): ProviderPicker {
  const page = container.ownerDocument
  if (typeof options.simulated !== 'boolean') throw new TypeError('workshop-picker: say whether the data is simulated')
  const limits = readLimits(options.limits)
  const session = createSession(options, {
    pageOrigin: page.location?.origin ?? '', savedDefault: options.savedDefault, newId: () => crypto.randomUUID(),
  })

  const make = (tag: string, attributes: Record<string, string>, ...children: (PickerElement | string)[]) => {
    const element = page.createElement(tag)
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value)
    for (const child of children) {
      if (typeof child === 'string') element.textContent = child
      else element.append(child)
    }
    return element
  }
  const clients: Client[] = ['codex', 'claude']
  const agents = clients.map((client) => {
    const input = make('input', { type: 'radio', name: 'client', value: client })
    const text = make('span', {})
    input.addEventListener('change', () => change({ client }))
    return { client, input, text, label: make('label', {}, input, text) }
  })
  const model = make('select', { id: 'model', autocomplete: 'off' })
  const effort = make('select', { id: 'effort', autocomplete: 'off' })
  const fact = () => make('dd', {})
  const facts = { requested: fact(), resolved: fact(), signIn: fact(), limit: fact(), turns: fact(), time: fact(), paid: fact(), run: fact(), used: fact() }
  const row = (term: string, value: PickerElement) => [make('dt', {}, term), value]
  const risk = make('p', { class: 'risk', id: 'risk' })
  const about = make('p', { class: 'about', id: 'about' },
    'The agent runs on this computer but can send your chat to its provider. Spending is not reported here. Ollama models are set up separately.')
  const create = make('button', { type: 'button', class: 'primary', 'aria-describedby': 'risk about' }, 'Create test counter')
  const edit = make('button', { type: 'button', class: 'primary', 'aria-describedby': 'risk about' }, 'Edit test counter')
  const save = make('button', { type: 'button' }, 'Save as my default')
  const status = make('p', { role: 'status' })
  const alert = make('p', { role: 'alert' })
  const stop = make('button', { type: 'button' }, 'Stop run')
  const resume = make('button', { type: 'button' }, 'Resume run')
  const reconnect = make('button', { type: 'button' }, 'Reconnect agents')
  const mode = options.simulated
    ? make('p', { class: 'mode simulated' }, 'Simulated data. No real agent, account or model is connected.')
    : make('p', { class: 'mode' }, 'Live mode, subscription sign-in only. API keys are not accepted.')

  const section = make('section', { 'aria-labelledby': 'heading' },
    make('h2', { id: 'heading' }, 'Agent for this chat'),
    mode,
    make('fieldset', {}, make('legend', {}, 'Agent'), make('div', { class: 'agents' }, ...agents.map(({ label }) => label))),
    make('div', { class: 'fields' },
      make('div', {}, make('label', { class: 'field', for: 'model' }, 'Model'), model),
      make('div', {}, make('label', { class: 'field', for: 'effort' }, 'Reasoning effort'), effort)),
    make('dl', {},
      ...row('Requested model', facts.requested), ...row('Resolves to', facts.resolved),
      ...row('Sign-in', facts.signIn), ...row('Usage limit', facts.limit),
      ...row('Turn budget', facts.turns), ...row('Time budget', facts.time), ...row('Paid extra usage', facts.paid)),
    risk,
    about,
    make('div', { class: 'buttons' }, create, edit, save),
    make('div', { class: 'messages' }, status, alert),
    make('div', { class: 'run', role: 'group', 'aria-labelledby': 'run-heading' },
      make('h3', { id: 'run-heading' }, 'Run controls'),
      make('dl', {}, ...row('Latest run', facts.run), ...row('Model it used', facts.used)),
      make('div', { class: 'buttons' }, stop, resume, reconnect)))

  const write = (element: PickerElement, text: string) => {
    // Writing the same text again would make a screen reader repeat it.
    if (element.textContent !== text) element.textContent = text
  }
  const drawn = new Map<PickerElement, string>()
  const fill = (select: PickerElement, prompt: string, values: string[], chosen: string) => {
    // A chosen value the catalog no longer has stays visible, marked as not offered.
    const missing = chosen !== '' && !values.includes(chosen)
    const shape = JSON.stringify([values, missing && chosen])
    if (drawn.get(select) !== shape) {
      drawn.set(select, shape)
      select.replaceChildren(
        make('option', { value: '' }, prompt),
        ...values.map((value) => make('option', { value }, value)),
        ...(missing ? [make('option', { value: chosen, disabled: '' }, `${chosen} (not offered)`)] : []))
    }
    select.value = chosen
  }

  let resumeHasFocus = false
  const render = (message = '') => {
    const view = session.view()
    const reconnection = session.reconnection()
    const catalog = view?.catalogs.find(({ client }) => client === view.choice.client)
    for (const { client, input, text } of agents) {
      const available = view?.catalogs.find((each) => each.client === client)?.availability === 'available'
      input.checked = view?.choice.client === client
      write(text, `${clientNames[client]} (${available ? 'available' : 'unavailable'})`)
    }
    const chosenModel = view?.choice.model ?? ''
    fill(model, 'Choose a model', catalog?.choices.map(({ id }) => id) ?? [], chosenModel)
    fill(effort, 'Choose an effort', view?.model?.efforts ?? [], view?.choice.effort ?? '')

    write(facts.requested, chosenModel || 'None chosen')
    write(facts.resolved, view?.model === undefined ? '–' : view.model.resolved ?? 'Not reported')
    write(facts.signIn, catalog === undefined ? '–' : signInText(view, options.simulated))
    write(facts.turns, limits === undefined ? 'Not reported' : `Up to ${count(limits.maxTurns, 'turn')}`)
    write(facts.time, limits === undefined ? 'Not reported' : `Up to ${timeText(limits)}`)
    write(facts.limit, catalog === undefined ? '–' : limitText(catalog.exhausted))
    write(facts.paid, catalog === undefined ? '–' : 'Unknown')
    write(facts.run, runText(view))
    write(facts.used, view?.run === undefined ? '–' : view.run.resolved ?? 'Not reported')
    write(risk, riskText(view))

    const ready = typeof view?.result === 'object'
    const busy = view?.run?.state === 'requested' || view?.run?.state === 'running' || view?.run?.control !== undefined
    // Not `disabled`, which would drop keyboard focus and hide the reason.
    for (const button of [create, edit]) button.setAttribute('aria-disabled', String(!ready || busy))
    save.setAttribute('aria-disabled', String(!ready))
    stop.setAttribute('aria-disabled', String(view?.canStop !== true))
    reconnect.setAttribute('aria-disabled', String(reconnection.state === 'asked' || reconnection.state === 'claimed'))
    const hideResume = view?.canResume !== true
    // Hiding the focused button would send a keyboard user back to the top of the page. Move first:
    // Chromium ignores the move once the button is hidden.
    if (hideResume && resumeHasFocus) stop.focus()
    resume.hidden = hideResume

    const { error, text } = message === '' ? messageFor(view, reconnection) : wrong(message)
    write(alert, error ? text : '')
    write(status, error ? '' : text)
  }

  const refuse = (problem: Refusal) => {
    render(problems[problem])
    if (problem === 'no-model' || problem === 'model-unavailable' || problem === 'no-effort-levels') model.focus()
    else if (problem === 'no-effort' || problem === 'effort-unsupported') effort.focus()
    else if (problem === 'disconnected') reconnect.focus()
    else if (problem !== 'busy') (agents.find(({ input }) => input.checked) ?? agents[0])?.input.focus()
  }
  const change = (next: { client: Client } | { model: string } | { effort: string }) => {
    session.choose(next)
    render()
  }
  const ask = (action: CounterAction) => {
    const answer = session.ask(action)
    if (answer === 'asked') render()
    else refuse(answer)
  }
  const control = (action: ControlAction) => {
    const answer = session.control(action)
    if (answer === 'disconnected') refuse(answer)
    else render(answer === 'unavailable' && action !== 'reconnect' ? unavailableControls[action] : '')
  }
  stop.addEventListener('click', () => control('stop'))
  resume.addEventListener('click', () => control('resume'))
  reconnect.addEventListener('click', () => control('reconnect'))
  resume.addEventListener('focus', () => { resumeHasFocus = true })
  resume.addEventListener('blur', () => { resumeHasFocus = false })
  model.addEventListener('change', () => change({ model: model.value }))
  effort.addEventListener('change', () => change({ effort: effort.value }))
  create.addEventListener('click', () => ask('create'))
  edit.addEventListener('click', () => ask('edit'))
  save.addEventListener('click', () => {
    const result = session.view()?.result ?? 'disconnected'
    if (typeof result === 'string') return refuse(result)
    session.saveDefault()
    return render()
  })

  // A shadow root keeps the page's styles out and ours in. A constructed sheet also works under a
  // content security policy that refuses <style>.
  const root = page.createElement('div')
  const shadow = root.attachShadow({ mode: 'open' })
  if (page.defaultView !== null) {
    const styles = new page.defaultView.CSSStyleSheet()
    styles.replaceSync(css)
    shadow.adoptedStyleSheets = [styles]
  }
  // To the page, keys pressed in here look pressed outside any field, which could trigger its shortcuts.
  for (const event of ['keydown', 'keypress', 'keyup']) shadow.addEventListener(event, (key) => key.stopPropagation())
  shadow.append(section)
  render()
  container.append(root)

  let disposed = false
  /** Shows the result of a call from the host, even if it threw. */
  const fromHost = <T>(run: () => T): T => {
    if (disposed) throw new Error('workshop-picker: this picker was removed')
    try {
      return run()
    } finally {
      render()
    }
  }
  return {
    read: () => disposed ? null : session.read(),
    claim: (requestId) => !disposed && fromHost(() => session.claim(requestId)),
    readControl() {
      const control = disposed ? null : session.readControl()
      // Hosts call this all the time, and drawing would clear the answer to a refused button.
      if (control !== null) render()
      return control
    },
    report: (requestId, report) => fromHost(() => session.report(requestId, report)),
    update: (host) => fromHost(() => session.update(host)),
    savedDefault: () => session.savedDefault(),
    dispose() {
      disposed = true
      root.remove()
    },
  }
}

function limitText(exhausted: boolean | null): string {
  if (exhausted === null) return 'Unknown'
  return exhausted ? 'Used up' : 'Not used up when last checked'
}

const count = (amount: number, unit: string) => `${amount} ${unit}${amount === 1 ? '' : 's'}`

function timeText({ timeoutMs }: RunLimits): string {
  const minutes = Math.floor(timeoutMs / 60_000)
  const seconds = (timeoutMs % 60_000) / 1000
  if (minutes === 0) return count(seconds, 'second')
  return seconds === 0 ? count(minutes, 'minute') : `${count(minutes, 'minute')} ${count(seconds, 'second')}`
}

/** A subscription only while nothing says otherwise: not for a client that is offline or was refused. */
function signInText(view: SessionView | undefined, simulated: boolean): string {
  const catalog = view?.catalogs.find(({ client }) => client === view.choice.client)
  if (catalog?.availability !== 'available') return 'Unavailable'
  const run = view?.run
  const refused = run?.state === 'failed' && run.code === 'sign-in-required'
    && run.request.selection.client === catalog.client
    && run.request.binding.accountGeneration === view?.accountGeneration
  if (refused) return 'Unavailable. Sign in on this computer.'
  return simulated ? 'Subscription (simulated)' : 'Subscription'
}

const isPending = ({ state }: Reconnection) => state === 'asked' || state === 'claimed'

interface Message {
  error: boolean
  text: string
}
const wrong = (text: string): Message => ({ error: true, text })
const fine = (text: string): Message => ({ error: false, text })

/** The one thing to say now. The link to the host comes first, because nothing else works without it. */
function messageFor(view: SessionView | undefined, reconnection: Reconnection): Message {
  // A press needs an answer. Anything still wrong shows again once it is settled.
  if (isPending(reconnection)) return fine('Reconnecting to the agents. A run in progress is not started again.')
  if (reconnection.state === 'failed') {
    return wrong(reconnection.code === 'sign-in-required'
      ? 'Could not reconnect. Sign in to the agent on this computer, then reconnect.'
      : 'Could not reconnect. Check that the agents and the local host are running, then reconnect.')
  }
  if (view === undefined) return wrong(problems.disconnected)
  const message = view.run?.control === undefined ? problemText(view) : undefined
  return message === undefined ? fine(statusText(view)) : wrong(message)
}

/** A choice not made yet is a status, not a problem. */
function problemText({ result, run, canResume }: SessionView): string | undefined {
  if (run?.state === 'running' && run.stopFailed) return 'The run could not be stopped and may still use your limit. Try Stop run again.'
  if (run?.state === 'failed' && !run.seen) {
    return failures[run.code ?? 'no-answer'] + (canResume ? ' Resume run continues the same session.' : '')
  }
  const undecided = typeof result === 'object' || result === 'no-client' || result === 'no-model' || result === 'no-effort'
  return undecided ? undefined : problems[result]
}

function controlText({ action, claimed }: { action: 'stop' | 'resume'; claimed: boolean }): string {
  if (action === 'resume') return claimed ? 'Resuming the same session.' : 'Waiting for the host to resume the run.'
  return claimed ? 'Stopping. Work already done is not undone.' : 'Waiting for the host to stop the run.'
}

function statusText({ run, notice, result, fromDefault }: SessionView): string {
  if (run?.control !== undefined) return controlText(run.control)
  if (run?.state === 'requested') return 'Waiting for the host to start the run.'
  if (notice !== undefined && notice !== 'reconnected') return notices[notice]
  const again = notice === undefined ? '' : `${notices[notice]} `
  if (run?.state === 'running') return `${again}Running. Changes you make now apply to the next run.`
  if (typeof result === 'string') return again + problems[result]
  if (run?.state === 'done') return `${again}Run finished. Ready for another.`
  return `${again}${fromDefault ? 'Using your default. ' : ''}Ready to run.`
}

function runText(view: SessionView | undefined): string {
  if (view?.run === undefined) return 'None in this chat'
  const { state, request: { action, selection } } = view.run
  const words = { requested: 'waiting', running: 'running', done: 'finished', failed: 'did not finish' }
  const word = view.run.control === undefined ? words[state] : { stop: 'stopping', resume: 'resuming' }[view.run.control.action]
  return `${action === 'create' ? 'Create' : 'Edit'} counter: ${word} (${clientNames[selection.client]}, ${selection.model}, ${selection.effort})`
}

function riskText(view: SessionView | undefined): string {
  const cost = 'Each run uses your account’s limit and may cost extra if paid usage or credits are on. This page cannot see that, so check your account first.'
  return view?.leavesSession
    ? `You changed the agent, model or effort, so the next run starts a new session without the earlier thread. ${cost}`
    : cost
}
