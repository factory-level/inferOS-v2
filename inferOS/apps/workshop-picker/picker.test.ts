import { expect, it, vi } from 'vitest'
import { pickerScript } from './bundle.ts'
import { binding, claude, codex, hostState } from './fixture.ts'
import { mountProviderPicker, type PickerElement } from './picker.ts'

type Listener = Parameters<PickerElement['addEventListener']>[1]

// Only the parts of an element the picker uses. Tab order and accessible names need the browser journey.
function fakePage() {
  const nodes = new Map<PickerElement, { tag: string; attributes: Map<string, string>; children: PickerElement[]; listeners: Map<string, Listener> }>()
  const page = { focused: '', removed: 0 }
  const keyListeners = new Map<string, Listener>()
  const nodeOf = (element: PickerElement) => {
    const node = nodes.get(element)
    if (node === undefined) throw new Error('this element is not from the fake page')
    return node
  }
  const createElement = (tag: string): PickerElement => {
    const attributes = new Map<string, string>()
    const children: PickerElement[] = []
    const listeners = new Map<string, Listener>()
    const element: PickerElement = {
      textContent: '', value: '', checked: false, hidden: false,
      setAttribute: (name, value) => void attributes.set(name, value),
      append: (...added) => void children.push(...added),
      replaceChildren: (...added) => void children.splice(0, children.length, ...added),
      addEventListener: (event, run) => void listeners.set(event, run),
      attachShadow: () => ({
        adoptedStyleSheets: [],
        append: (child) => void children.push(child),
        addEventListener: (event, run) => void keyListeners.set(event, run),
      }),
      focus: () => { page.focused = attributes.get('id') ?? attributes.get('value') ?? '' },
      remove: () => { page.removed += 1 },
    }
    nodes.set(element, { tag, attributes, children, listeners })
    return element
  }
  const body = createElement('body')
  const all = (from = body): PickerElement[] => [from, ...nodeOf(from).children.flatMap((child) => all(child))]
  const container = {
    append: (child: PickerElement) => body.append(child),
    ownerDocument: {
      location: { origin: binding.origin }, createElement,
      defaultView: { CSSStyleSheet: class { replaceSync(css: string) { expect(css).toContain(':focus-visible') } } },
    },
  }
  return { page, container, all, nodeOf, keyListeners }
}

function open(options = {}) {
  const { page, container, all, nodeOf, keyListeners } = fakePage()
  const picker = mountProviderPicker(container, { ...hostState(), simulated: true, ...options })
  const find = (what: string, matches: (element: PickerElement) => boolean) => {
    const found = all().find(matches)
    if (found === undefined) throw new Error(`there is no ${what}`)
    return found
  }
  const byAttribute = (name: string, value: string) => find(value, (element) => nodeOf(element).attributes.get(name) === value)
  const fire = (element: PickerElement, event: string) => nodeOf(element).listeners.get(event)?.({ stopPropagation: () => {} })
  const set = (id: string, value: string) => {
    const select = byAttribute('id', id)
    select.value = value
    fire(select, 'change')
  }
  const agent = (client: string) => fire(byAttribute('value', client), 'change')
  return {
    page, picker, keyListeners, set, agent,
    press: (label: string) => fire(find(label, (element) => nodeOf(element).tag === 'button' && element.textContent === label), 'click'),
    choose() {
      agent('codex')
      set('model', 'c-latest')
      set('effort', 'high')
    },
    status: () => byAttribute('role', 'status').textContent,
    shows: (label: string) => !find(label, (element) => nodeOf(element).tag === 'button' && element.textContent === label).hidden,
    alert: () => byAttribute('role', 'alert').textContent,
    text: () => all().filter(({ hidden }) => !hidden).map(({ textContent }) => textContent).join('\n'),
  }
}

it('hands the host the chosen settings and the action', () => {
  const { choose, press, picker, status, text } = open()
  choose()
  expect(status()).toBe('Ready to run.')
  expect(text()).toContain('c-5')
  press('Edit test counter')
  const request = picker.read()
  expect(request).toMatchObject({ binding, selection: { client: 'codex', model: 'c-latest', effort: 'high' }, action: 'edit' })
  const id = request?.requestId ?? ''
  expect(picker.claim(id)).toBe(true)
  expect(picker.report(id, { state: 'failed', code: 'no-answer' })).toBe(true)
  expect(text()).toContain('the counter may have changed')
})

it('explains a refused button and moves focus to the field to fix', () => {
  const { press, picker, alert, page, agent, set } = open()
  press('Create test counter')
  expect(alert()).toBe('Choose an agent.')
  expect(page.focused).toBe('codex')
  agent('claude')
  press('Create test counter')
  expect(page.focused).toBe('model')
  set('model', 'a-large')
  press('Save as my default')
  expect(alert()).toBe('Choose a reasoning effort.')
  expect(page.focused).toBe('effort')
  expect(picker.read()).toBeNull()
})

it('labels made-up data, unknown limits and paid usage, and never shows the binding', () => {
  const { agent, text } = open()
  agent('claude')
  expect(text()).toContain('Simulated data.')
  expect(text().match(/^Unknown$/gm)).toHaveLength(2)
  expect(text()).toContain('may cost extra')
  for (const id of ['owner-1', 'space-1', 'chat-1', 'run-1']) expect(text()).not.toContain(id)
  expect(open({ simulated: false }).text()).not.toContain('Simulated data.')
  expect(() => open({ simulated: undefined })).toThrow('simulated')
})

it('shows a chosen model that is no longer offered', () => {
  const { choose, picker, text, alert } = open()
  choose()
  picker.update(hostState({}, [{ ...codex, choices: [] }, claude]))
  expect(text()).toContain('c-latest (not offered)')
  expect(alert()).toContain('not offered now')
})

it('says so when the host state is not valid', () => {
  const { picker, alert } = open()
  expect(() => picker.update({ binding, catalogs: [] })).toThrow('catalogs')
  expect(alert()).toContain('lost its connection')
})

it('refuses to mount for another origin', () => {
  expect(() => open(hostState({ origin: 'http://127.0.0.1:2' }))).toThrow('not the origin of this page')
})

it('keeps key presses from the page', () => {
  const { keyListeners } = open()
  const stopPropagation = vi.fn<() => void>()
  for (const event of ['keydown', 'keypress', 'keyup']) keyListeners.get(event)?.({ stopPropagation })
  expect(stopPropagation).toHaveBeenCalledTimes(3)
})

it('stops working once removed', () => {
  const { choose, press, picker, page } = open()
  choose()
  press('Create test counter')
  const id = picker.read()?.requestId ?? ''
  picker.dispose()
  expect(page.removed).toBe(1)
  expect(picker.read()).toBeNull()
  expect(picker.claim(id)).toBe(false)
  expect(picker.readControl()).toBeNull()
  expect(() => picker.update(hostState())).toThrow('removed')
})

it('bundles to one expression with no module syntax', () => {
  const script = pickerScript()
  expect(script).not.toMatch(/^\s*(import|export)\b/m)
  expect(script.startsWith('(() => {')).toBe(true)
  expect(script.endsWith('})()')).toBe(true)
})

it('stops a run, then resumes it only when the host allows that', () => {
  const { choose, press, picker, shows, status, alert, text } = open()
  choose()
  press('Stop run')
  expect(alert()).toBe('Nothing is running in this chat.')
  expect(picker.readControl()).toBeNull()
  expect(alert()).toBe('Nothing is running in this chat.')
  press('Create test counter')
  const id = picker.read()?.requestId ?? ''
  picker.claim(id)
  press('Stop run')
  expect(status()).toBe('Waiting for the host to stop the run.')
  expect(picker.readControl()).toEqual({ requestId: id, action: 'stop' })
  expect(picker.readControl()).toBeNull()
  expect(status()).toBe('Stopping. Work already done is not undone.')
  picker.report(id, { state: 'running', stopFailed: true })
  expect(alert()).toContain('could not be stopped')
  press('Stop run')
  picker.readControl()
  expect(shows('Resume run')).toBe(false)
  picker.report(id, { state: 'failed', code: 'stopped', resumable: true })
  expect(alert()).toContain('The run was stopped.')
  expect(shows('Resume run')).toBe(true)
  press('Resume run')
  expect(picker.readControl()).toEqual({ requestId: id, action: 'resume' })
  expect(shows('Resume run')).toBe(false)
  expect(text()).toContain('Create counter: resuming')
  picker.report(id, { state: 'running' })
  expect(status()).toContain('Running.')
})

it('reconnects from a locked picker', () => {
  const { press, picker, alert, status, page } = open()
  expect(() => picker.update({ binding, catalogs: [] })).toThrow('catalogs')
  press('Create test counter')
  // The fake page knows an element by its ID or value, and this button has neither.
  expect(page.focused).toBe('')
  press('Reconnect agents')
  expect(alert()).toBe('')
  expect(status()).toContain('Reconnecting')
  expect(picker.readControl()?.action).toBe('reconnect')
  expect(() => picker.update({ binding, catalogs: [] })).toThrow('catalogs')
  expect(alert()).toContain('Could not reconnect.')
  press('Reconnect agents')
  picker.readControl()
  picker.update(hostState())
  expect(status()).toBe('Reconnected. Choose an agent.')
})

it('shows limits only as the host reports them', () => {
  expect(open().text().match(/^Not reported$/gm)).toHaveLength(2)
  const { text } = open({ limits: { maxTurns: 1, timeoutMs: 90_000 } })
  expect(text()).toContain('Up to 1 turn\n')
  expect(text()).toContain('Up to 1 minute 30 seconds')
  expect(open({ limits: { maxTurns: 2, timeoutMs: 45_000 } }).text()).toContain('Up to 45 seconds')
  expect(() => open({ limits: { maxTurns: -1, timeoutMs: 1 } })).toThrow('limits.maxTurns')
})

it('names subscription sign-in in live mode until sign-in is unavailable', () => {
  const { choose, press, picker, text, set } = open({ simulated: false })
  expect(text()).toContain('Live mode, subscription sign-in only.')
  choose()
  expect(text()).toMatch(/^Subscription$/m)
  press('Create test counter')
  const id = picker.read()?.requestId ?? ''
  picker.claim(id)
  picker.report(id, { state: 'failed', code: 'sign-in-required' })
  set('effort', 'low')
  expect(text()).toContain('Unavailable. Sign in on this computer.')
  picker.update(hostState({ accountGeneration: 2 }))
  choose()
  expect(text()).toMatch(/^Subscription$/m)
  picker.update(hostState({}, [{ ...codex, availability: 'unavailable' }, claude]))
  expect(text()).not.toMatch(/^Subscription$/m)
  expect(text()).toContain('may cost extra')
})
