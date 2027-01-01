import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pickerScript } from './bundle.ts'
import { startPickerDemo } from './server.ts'

// A keyboard run through the demo in a real browser. inferOS/ has no browser driver, so the caller
// passes in a Playwright page. See docs/workshop-picker.md.

interface Locator {
  waitFor(): Promise<void>
  focus(): Promise<void>
  selectOption(value: string): Promise<unknown>
  textContent(): Promise<string | null>
  inputValue(): Promise<string>
  evaluate(script: string): Promise<unknown>
  filter(options: { hasText: string }): Locator
}

export interface JourneyPage {
  goto(url: string): Promise<unknown>
  reload(): Promise<unknown>
  keyboard: { press(key: string): Promise<void> }
  getByRole(role: 'radio' | 'combobox' | 'button' | 'status' | 'alert', options?: { name: string | RegExp }): Locator
  getByText(text: string): Locator
  evaluate(script: string): Promise<unknown>
  setViewportSize(size: { width: number; height: number }): Promise<void>
  screenshot(options: { path: string; fullPage: boolean }): Promise<unknown>
  on(event: 'pageerror', run: (error: Error) => void): unknown
  on(event: 'console', run: (message: { type(): string; text(): string }) => void): unknown
}

/** Throws at the first step that goes wrong. Saves screenshots in `folder`, and returns the steps that passed. */
export async function runJourney(page: JourneyPage, folder: string): Promise<string[]> {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  const passed: string[] = []
  const done = (step: string) => passed.push(step)
  const shot = (name: string) => page.screenshot({ path: join(folder, `${name}.png`), fullPage: true })
  const press = async (...keys: string[]) => {
    for (const key of keys) await page.keyboard.press(key)
  }
  const model = page.getByRole('combobox', { name: 'Model' })
  const effort = page.getByRole('combobox', { name: 'Reasoning effort' })
  const create = page.getByRole('button', { name: 'Create test counter' })
  const edit = page.getByRole('button', { name: 'Edit test counter' })
  const says = (text: string) => page.getByRole('status').filter({ hasText: text }).waitFor()
  const warns = (text: string) => page.getByRole('alert').filter({ hasText: text }).waitFor()
  /** The accessible-name source of whatever has focus, inside the picker or out. */
  const focused = () => page.evaluate(`(() => {
    let element = document.activeElement
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement
    return element?.value || element?.id || element?.textContent
  })()`)

  const demo = await startPickerDemo()
  try {
    await page.goto(demo.url)
    await page.getByText('Simulated data. No real agent, account or model is connected.').waitFor()
    await says('Choose an agent.')
    done('opens with a simulated-data label and nothing chosen')

    await page.getByRole('combobox', { name: 'Chat' }).focus()
    await press('Tab', 'Space')
    assert.equal(await focused(), 'codex')
    await press('ArrowDown')
    assert.equal(await focused(), 'claude')
    await press('ArrowUp', 'Tab')
    assert.equal(await focused(), 'model')
    await says('Choose a model.')
    await press('ArrowDown')
    assert.equal(await model.inputValue(), 'demo-codex-latest')
    await press('Tab', 'ArrowDown', 'ArrowDown')
    assert.equal(await effort.inputValue(), 'medium')
    await says('Ready to run.')
    await page.getByText('demo-codex-5').waitFor()
    await shot('codex')
    done('chooses agent, model and effort with the keyboard alone')

    await press('Tab')
    assert.equal(await focused(), 'Create test counter')
    await press('Enter', 'Enter')
    await warns('This chat already has a run.')
    await page.getByText('Counter: 0').waitFor()
    await says('Run finished.')
    assert.equal(await focused(), 'Create test counter')
    done('runs once when Enter is pressed twice, and keeps focus')

    await press('Tab', 'Enter')
    // Until the host claims it, changing chat would withdraw the request.
    await says('Running.')
    await page.getByRole('combobox', { name: 'Chat' }).selectOption('demo-kitchen')
    await says('Choose an agent.')
    await page.getByRole('radio', { name: /^Claude Code/ }).focus()
    await press('Space')
    await model.selectOption('demo-claude-large')
    await effort.selectOption('high')
    await shot('claude')
    await create.focus()
    await press('Enter')
    await says('Run finished.')
    await page.getByText('Counter: 0').waitFor()
    await page.getByRole('combobox', { name: 'Chat' }).selectOption('demo-garden')
    await page.getByText('Counter: 1').waitFor()
    assert.equal(await model.inputValue(), 'demo-codex-latest')
    done('keeps two chats on different agents apart while one runs')

    await page.getByRole('button', { name: 'Save as my default' }).focus()
    await press('Enter')
    await says('Saved as your default')
    await page.evaluate("new Promise((resolve) => setTimeout(resolve, 300))")
    await page.reload()
    await says('Using your default. Ready to run.')
    done('opens with the saved default after a reload')

    await page.getByRole('combobox', { name: 'Situation' }).selectOption('model-withdrawn')
    await warns('This model is not offered now.')
    assert.equal(await model.inputValue(), 'demo-codex-latest')
    await edit.focus()
    await press('Enter')
    assert.equal(await focused(), 'demo-codex-latest')
    await shot('refused')
    done('refuses a withdrawn model, moves focus to it and picks no other')

    await page.getByRole('combobox', { name: 'Situation' }).selectOption('codex-limit')
    await warns('This agent has used up its limit.')
    await page.getByRole('combobox', { name: 'Situation' }).selectOption('normal')
    await page.getByRole('combobox', { name: 'Next run' }).selectOption('sign-in')
    await create.focus()
    await press('Enter')
    await warns('Sign in to the agent on this computer')
    await page.getByText('No counter in this chat yet.').waitFor()
    done('shows a used-up limit and a clean sign-in failure')

    const nextRun = page.getByRole('combobox', { name: 'Next run' })
    const counter = (text: string) => page.getByText(text).waitFor()
    await nextRun.selectOption('finish')
    await create.focus()
    await press('Enter')
    await says('Running.')
    await press('Tab', 'Tab', 'Tab')
    assert.equal(await focused(), 'Stop run')
    await press('Enter')
    await warns('The run was stopped.')
    await counter('No counter in this chat yet.')
    await press('Tab')
    assert.equal(await focused(), 'Resume run')
    await shot('stopped')
    await press('Enter')
    await says('Running.')
    assert.equal(await focused(), 'Stop run')
    await says('Run finished.')
    await counter('Counter: 0')
    done('stops a run and resumes it from the keyboard, and keeps focus when Resume goes')

    await nextRun.selectOption('ignores-stop')
    await edit.focus()
    await press('Enter')
    await says('Running.')
    await page.getByRole('button', { name: 'Stop run' }).focus()
    await press('Enter')
    await warns('The run could not be stopped')
    await counter('Counter: 1')
    done('says so when a run cannot be stopped')

    const situation = page.getByRole('combobox', { name: 'Situation' })
    await nextRun.selectOption('cannot-reconnect')
    await situation.selectOption('host-lost')
    await warns('The picker lost its connection')
    await create.focus()
    await press('Enter')
    assert.equal(await focused(), 'Reconnect agents')
    await press('Enter')
    await says('Reconnecting to the agents.')
    await warns('Could not reconnect.')
    await nextRun.selectOption('finish')
    await page.getByRole('button', { name: 'Reconnect agents' }).focus()
    await press('Enter', 'Enter')
    await says('Reconnected. Run finished.')
    assert.equal(await focused(), 'Reconnect agents')
    await counter('Counter: 1')
    done('reconnects after one failure, and runs nothing again')

    await effort.selectOption('low')
    await page.getByText('the next run starts a new session').waitFor()
    await page.setViewportSize({ width: 320, height: 900 })
    assert.equal(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), true)
    await shot('compact')
    await page.setViewportSize({ width: 1280, height: 720 })
    done('fits a 320-pixel page and warns that a new effort starts a new session')

    await page.getByRole('button', { name: 'Sign in as another account' }).focus()
    await press('Enter')
    await says('The signed-in account changed.')
    assert.equal(await model.inputValue(), '')
    done('clears the choice when the account changes')

    // The integration path: one expression, no global, a container that is already on the page.
    assert.equal(await page.evaluate(`(() => {
      const before = Object.keys(globalThis).length
      const mounted = ${pickerScript()}.mount(document.body, {
        simulated: true,
        binding: { origin: location.origin, runId: 'r', owner: 'o', workspace: 'w', conversation: 'c', accountGeneration: 1 },
        catalogs: ['codex', 'claude'].map((client) => ({ client, availability: 'available', choices: [], exhausted: null, paidExtras: 'unknown' })),
      })
      const clean = mounted.read() === null && Object.keys(globalThis).length === before
      mounted.dispose()
      return clean
    })()`), true)
    done('mounts from the one-expression bundle without adding a global')

    assert.deepEqual(errors, [])
    done('logs no page error')
    return passed
  } finally {
    await demo.close()
  }
}
