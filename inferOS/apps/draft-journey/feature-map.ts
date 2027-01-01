/** What a person can find on the draft screen, and what each step has to show. See docs/browser-journey.md. */

export const CONTROLS = {
  draft: { role: 'combobox', name: 'Draft' },
  title: { role: 'textbox', name: 'Title' },
  body: { role: 'textbox', name: 'Body' },
  save: { role: 'button', name: 'Save' },
  retry: { role: 'button', name: 'Try again' },
  reload: { role: 'button', name: 'Reload draft' },
} as const
export type ControlId = keyof typeof CONTROLS
export const CONTROL_IDS = ['draft', 'title', 'body', 'save', 'retry', 'reload'] as const satisfies readonly ControlId[]

export const MESSAGES = {
  empty: { role: 'status', text: 'New draft.' },
  edited: { role: 'status', text: 'Not saved yet.' },
  opening: { role: 'status', text: 'Opening…' },
  'opened-1': { role: 'status', text: 'Opened. Revision 1.' },
  'opened-2': { role: 'status', text: 'Opened. Revision 2.' },
  saved: { role: 'status', text: 'Saved.' },
  lost: { role: 'alert', text: 'No answer. Your draft may or may not be saved. Try again.' },
  refused: { role: 'alert', text: 'You may not save this draft. Your text is still here.' },
  stale: { role: 'alert', text: 'This draft changed elsewhere. Reload it to see the latest.' },
  blank: { role: 'alert', text: 'This draft needs a title of up to 200 characters.' },
} as const
export type MessageId = keyof typeof MESSAGES

const isMessageId = (id: string): id is MessageId => Object.hasOwn(MESSAGES, id)

/** The message on screen. Exactly one of the two regions may hold text. */
export function messageOf(status: string, alert: string): MessageId | 'unexpected' {
  for (const [id, { role, text }] of Object.entries(MESSAGES)) {
    const [shown, other] = role === 'status' ? [status, alert] : [alert, status]
    if (shown === text && other === '' && isMessageId(id)) return id
  }
  return 'unexpected'
}

/** One save as the decision trace tells it. `linked`: it names the attempt just before it. */
export interface SaveOutcome {
  reason: string
  effects: number | null
  linked: boolean
}

/** Everything that is compared after a step. It holds no text that somebody typed. */
export interface ScreenState {
  message: MessageId | 'unexpected'
  focus: ControlId | 'page' | 'other'
  draft: string
  /** Title and body show what this step expects. */
  fieldsMatch: boolean
  saveEnabled: boolean
  /** Whether Try again is offered. Every other control has to be there exactly once. */
  retryOffered: boolean
  controlsFound: boolean
  /** Save requests the page sent, and those the server received. They differ if the browser repeats one. */
  sent: number
  received: number
  /** From here on, read through a second database connection or the trace, not from the page. */
  revision: number
  storedMatches: boolean
  writes: number
  receipts: number
  outcomes: readonly SaveOutcome[]
}

export type StateKey = keyof ScreenState

export const START: ScreenState = {
  message: 'empty', focus: 'page', draft: 'D-17', fieldsMatch: true, saveEnabled: true, retryOffered: false,
  controlsFound: true, sent: 0, received: 0, revision: 0, storedMatches: true, writes: 0, receipts: 0, outcomes: [],
}
