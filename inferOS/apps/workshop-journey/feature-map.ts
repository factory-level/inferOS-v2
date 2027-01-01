/**
 * The versioned map of the Workshop controls and journeys the driver uses. Controls are found as a
 * person finds them: by role and exact accessible name, or by visible text. Change the version when
 * a control, an expected state or the fixture changes.
 */
export const MAP_VERSION = '1.0.0'

export type Control =
  | { by: 'role'; role: 'button' | 'textbox' | 'heading' | 'menuitem'; name?: string }
  | { by: 'label' | 'placeholder' | 'text'; name: string }

export const CONTROLS = {
  username: { by: 'label', name: 'Username' },
  password: { by: 'label', name: 'Password' },
  signIn: { by: 'role', role: 'button', name: 'Sign in' },
  signInError: { by: 'text', name: 'Invalid username or password' },
  setupNext: { by: 'role', role: 'button', name: 'Next' },
  setupFinish: { by: 'role', role: 'button', name: "Let's build" },
  home: { by: 'role', role: 'heading', name: 'What are we working on?' },
  newMessage: { by: 'placeholder', name: 'Start a new conversation…' },
  followUp: { by: 'placeholder', name: 'Ask a follow-up…' },
  model: { by: 'role', role: 'button', name: 'Select model' },
  noAgent: { by: 'role', role: 'menuitem', name: 'No agent' },
  send: { by: 'role', role: 'button', name: 'Send message' },
  rename: { by: 'role', role: 'button', name: 'Rename workspace' },
  codeTab: { by: 'role', role: 'button', name: 'Code' },
  fixtureFile: { by: 'role', role: 'button', name: 'client.js' },
  editor: { by: 'role', role: 'textbox' },
  pending: { by: 'text', name: 'Pending changes' },
  accept: { by: 'role', role: 'button', name: 'Accept changes' },
  accepted: { by: 'text', name: 'Changes accepted' },
  reconnecting: { by: 'text', name: 'Reconnecting…' },
  linkError: { by: 'role', role: 'heading', name: 'Nothing found at this link' },
  toWorkspaces: { by: 'role', role: 'button', name: 'Go to workspaces' },
} as const satisfies Record<string, Control>

export type ControlName = keyof typeof CONTROLS

/** The sandboxed frame a Gadget is drawn in. */
export const GADGET_FRAME = 'iframe[title="Gadget UI"]'

const source = (value: string) =>
  `export default { main() { document.body.textContent = ${JSON.stringify(value)} } }`

const BEFORE = 'Site visits: 10'
const AFTER = 'Site visits: 11'

/** Pinned before any fault is injected. All of it is made up. */
export const FIXTURE = {
  gadgetTitle: 'Journey fixture',
  chatMessage: 'Journey fixture chat',
  file: 'client.js',
  before: { shown: BEFORE, stored: source(BEFORE) },
  after: { shown: AFTER, stored: source(AFTER) },
  server: 'import { DurableObject } from "cloudflare:workers"\nexport class Gadget extends DurableObject {}\n',
  /** One new commit on the Gadget, whose only parent is the old head. */
  expectedWrites: 1,
} as const

export const JOURNEY_IDS = ['sign-in', 'workspace', 'chat', 'gadget', 'recovery'] as const
export type JourneyId = (typeof JOURNEY_IDS)[number]

/** Steps that other code reads back from a result, by name. */
export const STEP = {
  wrongPassword: 'see the error for a wrong password',
  reloaded: 'reload and see the new value',
  oneRevision: 'find exactly one new revision through the API',
  noFurtherRevision: 'find no further revision through the API',
} as const

export interface Journey {
  controls: readonly ControlName[]
  /** What the person sees, including where focus goes. */
  shows: string
  /** The only writes the journey may make. */
  effects: string
  /** What the independent API read must find. */
  observed: string
}

export const JOURNEYS: Record<JourneyId, Journey> = {
  'sign-in': {
    controls: ['username', 'password', 'signIn', 'signInError', 'setupNext', 'setupFinish', 'home'],
    shows: 'Focus starts on Username. A wrong password shows an error. The right one opens Home, after first-time setup if it is due.',
    effects: 'A session. On the first visit, the setup choices and built-in tools.',
    observed: 'The API knows the same synthetic user.',
  },
  workspace: {
    controls: ['newMessage', 'model', 'noAgent', 'rename'],
    shows: 'Enter sends the first message and opens its workspace. Rename moves focus to the title; Enter keeps the new one.',
    effects: 'One workspace with one chat, one message and a new title.',
    observed: 'Exactly one more workspace, with that title and message.',
  },
  chat: {
    controls: ['followUp', 'send'],
    shows: 'The second message appears after Send is clicked.',
    effects: 'One message. No agent runs.',
    observed: 'Two messages in order, both by the signed-in person.',
  },
  gadget: {
    controls: ['codeTab', 'fixtureFile', 'editor', 'pending', 'accept', 'accepted'],
    shows: 'The Gadget shows the old value. After the edit, one Accept and a reload, it shows the new one.',
    effects: 'One commit on the fixture Gadget.',
    observed: 'One more revision, whose parent is the old head and whose file holds exactly the new text.',
  },
  recovery: {
    controls: ['reconnecting', 'linkError', 'toWorkspaces'],
    shows: 'A lost connection shows Reconnecting…, which goes away once it is back. A bad link moves focus to its error and offers a way out.',
    effects: 'None.',
    observed: 'The Gadget still has the same head and revisions.',
  },
}
