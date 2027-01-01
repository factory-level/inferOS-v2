import type { Binding, Catalog, PickerRequest } from './selection.ts'
import type { Failure } from './session.ts'
import type { PickerContainer, PickerOptions, ProviderPicker } from './picker.ts'

// A scripted host for the demo page. Every name, model and answer here is made up.

interface DemoControl extends PickerContainer {
  value: string
  textContent: string | null
  addEventListener(event: string, run: () => void): void
}

export interface DemoPage {
  getElementById(id: string): DemoControl | null
}

export interface DemoStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const STORED = 'inferos-picker-demo-default'
const FAILED: Readonly<Record<string, Failure>> = { 'sign-in': 'sign-in-required', 'no-answer': 'no-answer' }

function catalogsFor(situation: string): Catalog[] {
  const codex: Catalog = {
    client: 'codex', availability: 'available', exhausted: situation === 'codex-limit', paidExtras: 'unknown',
    choices: [
      { id: 'demo-codex-latest', resolved: 'demo-codex-5', efforts: ['low', 'medium', 'high'] },
      { id: 'demo-codex-mini', efforts: ['low', 'medium'] },
    ],
  }
  const claude: Catalog = {
    client: 'claude', availability: situation === 'claude-offline' ? 'unavailable' : 'available', exhausted: null, paidExtras: 'unknown',
    choices: [
      { id: 'demo-claude-large', resolved: 'demo-claude-large-5', efforts: ['low', 'high', 'max'] },
      { id: 'demo-claude-small', efforts: [] },
    ],
  }
  if (situation === 'model-withdrawn') codex.choices.shift()
  return [codex, claude]
}

export function startDemo(
  page: DemoPage,
  mount: (container: PickerContainer, options: PickerOptions) => ProviderPicker,
  { origin, storage, runTime = 1500 }: { origin: string; storage: DemoStorage; runTime?: number },
): ProviderPicker {
  const find = (id: string) => {
    const element = page.getElementById(id)
    if (element === null) throw new Error(`the demo page has no #${id}`)
    return element
  }
  const chat = find('chat')
  const situation = find('situation')
  const outcome = find('outcome')
  const counter = find('counter')
  const counters = new Map<string, number>()
  let generation = 1

  const host = () => {
    const binding: Binding = {
      origin, runId: 'demo-run', owner: 'demo-owner', workspace: 'demo-workspace',
      conversation: chat.value, accountGeneration: generation,
    }
    return { binding, catalogs: catalogsFor(situation.value) }
  }
  const showCounter = () => {
    const value = counters.get(chat.value)
    counter.textContent = value === undefined ? 'No counter in this chat yet.' : `Counter: ${value}`
  }

  const stored = storage.getItem(STORED)
  const savedDefault: unknown = stored === null ? undefined : JSON.parse(stored)
  const picker = mount(find('picker'), { ...host(), simulated: true, savedDefault })

  const run = ({ requestId, binding, selection, action }: PickerRequest) => {
    if (!picker.claim(requestId)) return
    const resolved = catalogsFor('').find(({ client }) => client === selection.client)
      ?.choices.find(({ id }) => id === selection.model)?.resolved
    const code = FAILED[outcome.value]
    setTimeout(() => {
      if (code !== undefined) {
        picker.report(requestId, { state: 'failed', code })
        return
      }
      counters.set(binding.conversation, action === 'create' ? 0 : (counters.get(binding.conversation) ?? 0) + 1)
      picker.report(requestId, { state: 'done', ...(resolved !== undefined && { resolved }) })
      showCounter()
    }, runTime)
  }

  const refresh = () => {
    picker.update(host())
    showCounter()
  }
  chat.addEventListener('change', refresh)
  situation.addEventListener('change', refresh)
  find('sign-in').addEventListener('click', () => {
    generation += 1
    refresh()
  })
  setInterval(() => {
    const request = picker.read()
    if (request !== null) run(request)
    const saved = picker.savedDefault()
    if (saved !== null) storage.setItem(STORED, JSON.stringify(saved))
  }, 100)
  showCounter()
  return picker
}
