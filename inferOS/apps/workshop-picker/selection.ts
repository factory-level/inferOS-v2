// What the host supplies and what a person may choose. No DOM, so a host can check a request again in Node.
// Everything here also runs in the page, which loads no packages, so these checks are written by hand.

export const CLIENTS = ['codex', 'claude'] as const
export type Client = (typeof CLIENTS)[number]
export const ACTIONS = ['create', 'edit'] as const
export type CounterAction = (typeof ACTIONS)[number]
export const CONTROLS = ['stop', 'reconnect', 'resume'] as const
export type ControlAction = (typeof CONTROLS)[number]

/** Where a request belongs. The host decides every field. `accountGeneration` changes on each sign-in. */
export interface Binding {
  origin: string
  runId: string
  owner: string
  workspace: string
  conversation: string
  accountGeneration: string | number
}

export interface ModelChoice {
  id: string
  /** The model that `id` stands for, if the client has said so. */
  resolved?: string
  efforts: string[]
}

export interface Catalog {
  client: Client
  availability: 'available' | 'unavailable'
  choices: ModelChoice[]
  /** `null` if the client does not say. */
  exhausted: boolean | null
  paidExtras: 'unknown'
}

export interface Selection {
  client: Client
  model: string
  effort: string
}

/** A selection in progress. An empty string is a choice not made yet. */
export interface Choice {
  client: Client | ''
  model: string
  effort: string
}

/** One press of a counter button, with its settings pinned. */
export interface PickerRequest {
  requestId: string
  binding: Binding
  selection: Selection
  action: CounterAction
  /** True unless the last run of this chat used the same client and account. */
  startsNewSession: boolean
}

/**
 * One press of Stop, Resume or Reconnect. For `stop` and `resume`, `requestId` is the run's own ID. A
 * `reconnect` is about the host and not one run, so it has an ID of its own.
 */
export interface PickerControl {
  requestId: string
  action: ControlAction
}

/** The most the host will allow. The picker shows these and the host enforces them. */
export interface RunLimits {
  maxTurns: number
  timeoutMs: number
}

export interface SavedDefault {
  origin: string
  owner: string
  accountGeneration: string | number
  selection: Selection
}

export interface HostState {
  binding: Binding
  catalogs: Catalog[]
}

export type Problem =
  | 'no-client' | 'client-unavailable' | 'quota-exhausted'
  | 'no-model' | 'model-unavailable'
  | 'no-effort' | 'effort-unsupported' | 'no-effort-levels'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A short name or ID on one line. */
export const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= 200 && !/\p{C}/u.test(value)

const isClient = (value: unknown): value is Client => CLIENTS.some((client) => client === value)
export const isAction = (value: unknown): value is CounterAction => ACTIONS.some((action) => action === value)
const isGeneration = (value: unknown): value is string | number => isName(value) || Number.isSafeInteger(value)

// An error names the field and never its value, which may be private.
const invalid = (what: string) => new TypeError(`workshop-picker: ${what} is not valid`)

function readBinding(value: unknown): Binding {
  if (!isRecord(value)) throw invalid('binding')
  const { origin, runId, owner, workspace, conversation, accountGeneration } = value
  if (!isName(origin)) throw invalid('binding.origin')
  if (!isName(runId)) throw invalid('binding.runId')
  if (!isName(owner)) throw invalid('binding.owner')
  if (!isName(workspace)) throw invalid('binding.workspace')
  if (!isName(conversation)) throw invalid('binding.conversation')
  if (!isGeneration(accountGeneration)) throw invalid('binding.accountGeneration')
  return { origin, runId, owner, workspace, conversation, accountGeneration }
}

function readChoice(value: unknown): ModelChoice {
  if (!isRecord(value)) throw invalid('a model choice')
  const { id, resolved, efforts } = value
  if (!isName(id)) throw invalid('a model ID')
  if (resolved !== undefined && !isName(resolved)) throw invalid('a resolved model')
  if (!Array.isArray(efforts) || !efforts.every(isName) || new Set(efforts).size !== efforts.length) throw invalid('efforts')
  return { id, efforts: [...efforts], ...(resolved !== undefined && { resolved }) }
}

function readCatalog(value: unknown): Catalog {
  if (!isRecord(value)) throw invalid('a catalog')
  const { client, availability, choices, exhausted, paidExtras } = value
  if (!isClient(client)) throw invalid('catalog.client')
  if (availability !== 'available' && availability !== 'unavailable') throw invalid('catalog.availability')
  if (!Array.isArray(choices)) throw invalid('catalog.choices')
  if (exhausted !== null && typeof exhausted !== 'boolean') throw invalid('catalog.exhausted')
  if (paidExtras !== 'unknown') throw invalid('catalog.paidExtras')
  const read = choices.map(readChoice)
  if (new Set(read.map(({ id }) => id)).size !== read.length) throw invalid('a repeated model ID')
  return { client, availability, choices: read, exhausted, paidExtras }
}

/** Copies only the known fields, so nothing else the host holds can reach the page. */
export function readHostState(value: unknown): HostState {
  if (!isRecord(value)) throw invalid('host state')
  const { binding, catalogs } = value
  if (!Array.isArray(catalogs)) throw invalid('catalogs')
  const read = catalogs.map(readCatalog)
  if (read.length !== CLIENTS.length || new Set(read.map(({ client }) => client)).size !== CLIENTS.length) {
    throw invalid('the list of catalogs, which needs one for each client,')
  }
  return { binding: readBinding(binding), catalogs: read }
}

function readSelection(value: unknown): Selection {
  if (!isRecord(value)) throw invalid('selection')
  const { client, model, effort } = value
  if (!isClient(client) || !isName(model) || !isName(effort)) throw invalid('selection')
  return { client, model, effort }
}

export function readSavedDefault(value: unknown): SavedDefault {
  if (!isRecord(value)) throw invalid('saved default')
  const { origin, owner, accountGeneration, selection } = value
  if (!isName(origin) || !isName(owner) || !isGeneration(accountGeneration)) throw invalid('saved default')
  return { origin, owner, accountGeneration, selection: readSelection(selection) }
}

const isLimit = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0

/** `undefined` if the host reports no limits. It throws instead of showing a limit that makes no sense. */
export function readLimits(value: unknown): RunLimits | undefined {
  if (value === undefined || value === null) return undefined
  if (!isRecord(value)) throw invalid('limits')
  const { maxTurns, timeoutMs } = value
  if (!isLimit(maxTurns)) throw invalid('limits.maxTurns')
  if (!isLimit(timeoutMs)) throw invalid('limits.timeoutMs')
  return { maxTurns, timeoutMs }
}

export const findModel = (catalogs: Catalog[], { client, model }: Choice): ModelChoice | undefined =>
  catalogs.find((catalog) => catalog.client === client)?.choices.find(({ id }) => id === model)

/** The selection if the catalog offers exactly this, or what is wrong with it. Nothing is substituted. */
export function checkChoice(catalogs: Catalog[], choice: Choice): Selection | Problem {
  const { client, model, effort } = choice
  if (client === '') return 'no-client'
  const catalog = catalogs.find((each) => each.client === client)
  if (catalog?.availability !== 'available') return 'client-unavailable'
  if (catalog.exhausted === true) return 'quota-exhausted'
  if (model === '') return 'no-model'
  const found = findModel(catalogs, choice)
  if (found === undefined) return 'model-unavailable'
  if (found.efforts.length === 0) return 'no-effort-levels'
  if (effort === '') return 'no-effort'
  return found.efforts.includes(effort) ? { client, model, effort } : 'effort-unsupported'
}

export const sameSelection = (a: Choice, b: Choice): boolean =>
  a.client === b.client && a.model === b.model && a.effort === b.effort

export const sameBinding = (a: Binding, b: Binding): boolean =>
  a.origin === b.origin && a.runId === b.runId && a.owner === b.owner && a.workspace === b.workspace
  && a.conversation === b.conversation && a.accountGeneration === b.accountGeneration

/**
 * For the host, outside the page: checks a request the page handed over against the host's own binding
 * and catalogs. Throws if it is malformed, belongs elsewhere or is not offered now.
 */
export function acceptRequest(value: unknown, host: HostState): PickerRequest {
  if (!isRecord(value)) throw invalid('request')
  const { requestId, action, startsNewSession } = value
  if (!isName(requestId)) throw invalid('request.requestId')
  if (!isAction(action)) throw invalid('request.action')
  if (typeof startsNewSession !== 'boolean') throw invalid('request.startsNewSession')
  const binding = readBinding(value['binding'])
  if (!sameBinding(binding, host.binding)) throw new Error('workshop-picker: the request belongs to another binding')
  const selection = checkChoice(host.catalogs, readSelection(value['selection']))
  if (typeof selection === 'string') throw new Error(`workshop-picker: the selection was refused: ${selection}`)
  return { requestId, binding, selection, action, startsNewSession }
}

/**
 * For the host, outside the page: checks the shape of what `readControl()` returned. The host must still
 * match a `stop` or `resume` to a run that it started itself.
 */
export function acceptControl(value: unknown): PickerControl {
  if (!isRecord(value)) throw invalid('control')
  const { requestId, action } = value
  if (!isName(requestId)) throw invalid('control.requestId')
  const known = CONTROLS.find((each) => each === action)
  if (known === undefined) throw invalid('control.action')
  return { requestId, action: known }
}
