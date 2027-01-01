import { createSession } from './session.ts'
import type { Failure, Notice, RunReport, SessionView } from './session.ts'
import type { Client, CounterAction, PickerRequest, Problem, SavedDefault } from './selection.ts'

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
  /** True if any of this is made up. The picker then says so for as long as it is shown. */
  simulated: boolean
  /** What `savedDefault()` returned earlier. It is not used for another owner, origin or sign-in. */
  savedDefault?: unknown
}

/** Everything in and out is plain data, so a browser driver can pass it along. */
export interface ProviderPicker {
  /** The request waiting for the host, or null. Reading it again returns the same `requestId`. */
  read(): PickerRequest | null
  /** True once per request, and never for one that was withdrawn. Start work only after true. */
  claim(requestId: string): boolean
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
}

const failures: Record<Failure, string> = {
  'sign-in-required': 'The run did not finish. Sign in to the agent on this computer, then try again.',
  'unavailable': 'The run failed because the agent is not available. Check that it is running, then try again.',
  'quota-exhausted': 'The run stopped at the usage limit. Wait for the limit to reset, or choose the other agent.',
  'model-rejected': 'The agent refused this model or effort. Choose another and try again.',
  'stopped': 'The run was stopped. Check the counter before you try again.',
  'no-answer': 'The run gave no clear result, and the counter may have changed. Check it before you try again.',
}

// Colors come from the page around it, so it follows that page's light or dark theme.
const css = `
  :host { display: block; font: 14px/1.5 system-ui, sans-serif; color: inherit; }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  section { border: 1px solid color-mix(in srgb, currentColor 25%, transparent); border-radius: 10px; padding: 16px; max-width: 42rem; container-type: inline-size; }
  h2 { font-size: 16px; line-height: 1.3; margin: 0 0 12px; }
  p, dl, dd, fieldset { margin: 0; padding: 0; border: 0; }
  .simulated { border: 1px dashed currentColor; border-radius: 6px; padding: 6px 10px; margin-bottom: 12px; font-weight: 600; }
  legend, label.field { display: block; font-weight: 600; padding: 0; margin-bottom: 4px; }
  .agents { display: flex; flex-wrap: wrap; gap: 4px 20px; }
  .agents label { display: flex; align-items: center; gap: 8px; min-height: 32px; cursor: pointer; }
  .fields { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 12px 0; }
  select, button { font: inherit; min-height: 36px; border-radius: 6px; max-width: 100%; }
  select { width: 100%; padding: 0 8px; }
  dl { display: grid; grid-template-columns: minmax(8rem, auto) 1fr; gap: 4px 16px; }
  dt { opacity: .8; }
  dd { overflow-wrap: anywhere; }
  .risk { margin: 12px 0; }
  .buttons { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }
  button { padding: 0 14px; border: 1px solid color-mix(in srgb, currentColor 50%, transparent); background: transparent; color: inherit; cursor: pointer; }
  button:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
  button[aria-disabled=true] { opacity: .6; cursor: not-allowed; }
  :focus-visible { outline: 3px solid Highlight; outline-offset: 2px; }
  [role=alert] { font-weight: 600; }
  .messages { min-height: 42px; }
  @container (max-width: 26rem) { .fields, dl { grid-template-columns: 1fr; } dd { margin-bottom: 6px; } }
`

/** Adds the picker to the end of `container`. It makes no requests and writes nothing outside its own element. */
export function mountProviderPicker(container: PickerContainer, options: PickerOptions): ProviderPicker {
  const page = container.ownerDocument
  if (typeof options.simulated !== 'boolean') throw new TypeError('workshop-picker: say whether the data is simulated')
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
  const facts = { requested: fact(), resolved: fact(), limit: fact(), paid: fact(), run: fact(), used: fact() }
  const row = (term: string, value: PickerElement) => [make('dt', {}, term), value]
  const risk = make('p', { class: 'risk', id: 'risk' })
  const create = make('button', { type: 'button', 'aria-describedby': 'risk' }, 'Create test counter')
  const edit = make('button', { type: 'button', 'aria-describedby': 'risk' }, 'Edit test counter')
  const save = make('button', { type: 'button' }, 'Save as my default')
  const status = make('p', { role: 'status' })
  const alert = make('p', { role: 'alert' })
  const simulated = make('p', { class: 'simulated' }, 'Simulated data. No real agent, account or model is connected.')
  simulated.hidden = !options.simulated

  const section = make('section', { 'aria-labelledby': 'heading' },
    make('h2', { id: 'heading' }, 'Agent for this chat'),
    simulated,
    make('fieldset', {}, make('legend', {}, 'Agent'), make('div', { class: 'agents' }, ...agents.map(({ label }) => label))),
    make('div', { class: 'fields' },
      make('div', {}, make('label', { class: 'field', for: 'model' }, 'Model'), model),
      make('div', {}, make('label', { class: 'field', for: 'effort' }, 'Reasoning effort'), effort)),
    make('dl', {},
      ...row('Requested model', facts.requested), ...row('Resolves to', facts.resolved),
      ...row('Usage limit', facts.limit), ...row('Paid extra usage', facts.paid),
      ...row('Latest run', facts.run), ...row('Model it used', facts.used)),
    risk,
    make('div', { class: 'buttons' }, create, edit, save),
    make('div', { class: 'messages' }, status, alert))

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

  const render = (message = '') => {
    const view = session.view()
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
    write(facts.limit, catalog === undefined ? '–' : limitText(catalog.exhausted))
    write(facts.paid, catalog === undefined ? '–' : 'Unknown')
    write(facts.run, runText(view))
    write(facts.used, view?.run === undefined ? '–' : view.run.resolved ?? 'Not reported')
    write(risk, riskText(view))

    const ready = typeof view?.result === 'object'
    const busy = view?.run?.state === 'requested' || view?.run?.state === 'running'
    // Not `disabled`, which would drop keyboard focus and hide the reason.
    for (const button of [create, edit]) button.setAttribute('aria-disabled', String(!ready || busy))
    save.setAttribute('aria-disabled', String(!ready))

    const error = message || errorText(view)
    write(alert, error)
    write(status, error === '' ? statusText(view) : '')
  }

  const refuse = (problem: Refusal) => {
    render(problems[problem])
    if (problem === 'no-model' || problem === 'model-unavailable' || problem === 'no-effort-levels') model.focus()
    else if (problem === 'no-effort' || problem === 'effort-unsupported') effort.focus()
    else if (problem !== 'busy' && problem !== 'disconnected') (agents.find(({ input }) => input.checked) ?? agents[0])?.input.focus()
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

/** What is wrong now. A choice not made yet is a status, not an error. */
function errorText(view: SessionView | undefined): string {
  if (view === undefined) return problems.disconnected
  const { result, run } = view
  if (run?.state === 'failed' && !run.seen) return failures[run.code ?? 'no-answer']
  if (typeof result === 'object' || result === 'no-client' || result === 'no-model' || result === 'no-effort') return ''
  return problems[result]
}

function statusText(view: SessionView | undefined): string {
  if (view === undefined) return ''
  const { run, notice, result, fromDefault } = view
  if (run?.state === 'requested') return 'Waiting for the host to start the run.'
  if (notice !== undefined) return notices[notice]
  if (run?.state === 'running') return 'Running. Changes you make now apply to the next run.'
  if (typeof result === 'string') return problems[result]
  if (run?.state === 'done') return 'Run finished. Ready for another.'
  return fromDefault ? 'Using your default. Ready to run.' : 'Ready to run.'
}

function runText(view: SessionView | undefined): string {
  if (view?.run === undefined) return 'None in this chat'
  const { state, request: { action, selection } } = view.run
  const words = { requested: 'waiting', running: 'running', done: 'finished', failed: 'did not finish' }
  return `${action === 'create' ? 'Create' : 'Edit'} counter: ${words[state]} (${clientNames[selection.client]}, ${selection.model}, ${selection.effort})`
}

function riskText(view: SessionView | undefined): string {
  const risks = [
    'The agent runs on this computer but can send your chat to its provider.',
    'Each run uses your account’s limit and may cost extra if paid usage is on. Check that in your account first.',
    'Sign-in type, time limit and spending are not reported here.',
    'Ollama models are set up separately.',
  ]
  if (view?.switchesClient) risks.unshift('You changed agent, so the next run starts a new session without the earlier thread.')
  return risks.join(' ')
}
