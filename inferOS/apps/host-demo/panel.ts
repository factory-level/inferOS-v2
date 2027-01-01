import { setTimeout as pause } from 'node:timers/promises'
import type { Action, Selection } from '../../infra/host-clients/counter.ts'
import { pickerScript } from '../workshop-picker/bundle.ts'
import type { ProviderPicker } from '../workshop-picker/picker.ts'
import { acceptControl, acceptRequest, sameSelection, type HostState } from '../workshop-picker/selection.ts'
import type { RunReport } from '../workshop-picker/session.ts'
import type { Page } from '../workshop-journey/browser.ts'
import { Incomplete } from '../workshop-journey/outcome.ts'
import type { Mode } from './providers.ts'

/** The handle stays in the driver. No binding, global function or HTTP endpoint can start a host tool. */
type DemoPicker = ProviderPicker & { announce(text: string): void }
interface Handle {
  evaluate<T>(read: (picker: DemoPicker) => T): Promise<T>
  evaluate<A, T>(use: (picker: DemoPicker, input: A) => T, input: A): Promise<T>
  dispose(): Promise<void>
}

function hasHandle(page: Page): page is Page & { evaluateHandle(expression: string): Promise<Handle> } {
  return 'evaluateHandle' in page && typeof page.evaluateHandle === 'function'
}

export function requirePage(href: string, { binding }: HostState) {
  const url = new URL(href)
  // Workshop drops ?chat=0 on an empty workspace. The driver independently checks the sole chat.
  const first = url.search === '' && binding.conversation === '0'
  const named = url.searchParams.get('chat') === binding.conversation && url.searchParams.getAll('chat').length === 1
  if (url.origin !== binding.origin || url.pathname !== '/workspace/' + binding.workspace
    || url.searchParams.has('agent') || (!first && !named)) {
    throw new Incomplete('the active chat changed')
  }
}

/** A single approved choice for this demonstration. The on-screen selection is checked against it. */
export function checkedPress(value: unknown, host: HostState, permitted: Selection, action: Action) {
  const request = acceptRequest(value, host)
  if (!sameSelection(request.selection, permitted) || request.action !== action || request.startsNewSession !== (action === 'create')) {
    throw new Incomplete('the requested account, action or model changed')
  }
  return request
}

export const LIMIT_MS = 240_000

/** Mount the real picker in this one local chat. Navigation destroys the handle. */
export async function showPicker(page: Page, host: HostState, mode: Mode) {
  requirePage(page.url(), host)
  if (!hasHandle(page)) throw new Incomplete('the browser cannot show the agent picker')
  const settings = JSON.stringify({ ...host, simulated: mode === 'scripted', limits: { maxTurns: 2, timeoutMs: LIMIT_MS } })
  const handle = await page.evaluateHandle(`(() => {
    const {mount} = ${pickerScript()}
    const panel = document.createElement('aside')
    panel.setAttribute('aria-label', 'Local Workshop counter')
    panel.style.cssText = 'position:fixed;left:10px;top:76px;z-index:2147483646;width:min(532px,96vw);max-height:119vh;overflow:auto;background:white;color:#123c34;box-shadow:0 5px 32px #17292036;border-radius:10px;zoom:0.76'
    const info = document.createElement('p')
    info.setAttribute('aria-live', 'polite')
    info.style.cssText = 'padding:11px 16px;margin:0;background:#12483a;color:white;font:600 16px/1.4 system-ui'
    info.textContent = 'First create a counter. Then change one click to add two.'
    const controls = document.createElement('div')
    panel.append(info, controls)
    document.body.append(panel)
    const picker = mount(controls, ${settings})
    return {...picker, announce: text => { info.textContent = text }, dispose:()=>{ picker.dispose(); panel.remove() }}
  })()`)

  async function select(permitted: Selection) {
    await page.getByRole('radio', { name: permitted.client === 'codex' ? 'Codex' : 'Claude Code' }).click()
    const model = page.getByRole('combobox', { name: 'Model', exact: true })
    const other = host.catalogs.find(c => c.client === permitted.client)?.choices.find(x => x.id !== permitted.model && x.efforts.length)
    if (other) await model.selectOption(other.id)
    await model.selectOption(permitted.model)
    await page.getByRole('combobox', { name: 'Reasoning effort', exact: true }).selectOption(permitted.effort)
    await page.getByRole('button', { name: 'Save as my default' }).click()
    return other !== undefined
  }

  async function request(action: Action, permitted: Selection, manual: boolean, signal: AbortSignal) {
    if (!manual) await page.getByRole('button', { name: action === 'create' ? 'Create test counter' : 'Edit test counter' }).click()
    while (!signal.aborted) {
      requirePage(page.url(), host)
      const next = await handle.evaluate(p => p.read())
      if (!next && manual) { await pause(150, undefined, { signal }); continue }
      const pressed = checkedPress(next, host, permitted, action)
      const claimed = await handle.evaluate((p, id) => p.claim(id), pressed.requestId)
      if (!claimed || await handle.evaluate((p, id) => p.claim(id), pressed.requestId)) throw new Incomplete('request was not claimed exactly once')
      return pressed
    }
    throw new Incomplete('the demonstration reached its time limit')
  }

  async function report(id: string, status: RunReport) {
    if (!await handle.evaluate((p, { id, status }) => p.report(id, status), { id, status })) {
      throw new Incomplete('the selected conversation is no longer running')
    }
  }

  async function control() {
    const press = await handle.evaluate(p => p.readControl())
    return press === null ? undefined : acceptControl(press)
  }

  return {
    select, request, report, control,
    announce: (text: string) => handle.evaluate((p, message) => p.announce(message), text),
    close: async () => {
      await handle.evaluate(p => p.dispose())
      await handle.dispose()
    },
  }
}
