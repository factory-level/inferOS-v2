import type { Binding, Catalog, HostState } from './selection.ts'

// Made-up host data for the tests.

export const binding: Binding = {
  origin: 'http://127.0.0.1:1', runId: 'run-1', owner: 'owner-1', workspace: 'space-1', conversation: 'chat-1', accountGeneration: 1,
}

export const codex: Catalog = {
  client: 'codex', availability: 'available', exhausted: false, paidExtras: 'unknown',
  choices: [{ id: 'c-latest', resolved: 'c-5', efforts: ['low', 'high'] }, { id: 'c-mini', efforts: ['low'] }],
}

export const claude: Catalog = {
  client: 'claude', availability: 'available', exhausted: null, paidExtras: 'unknown',
  choices: [{ id: 'a-large', efforts: ['high', 'max'] }, { id: 'a-small', efforts: [] }],
}

export const hostState = (changes: Partial<Binding> = {}, catalogs: Catalog[] = [codex, claude]): HostState =>
  ({ binding: { ...binding, ...changes }, catalogs })
