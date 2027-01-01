/**
 * Works out what must be true from the actions that really happened, and compares it with the screen and
 * with storage. It never sees which build is running or what a planner hoped for.
 */
import { ASSERTIONS, type Action, type Facts, type Failure, type Fixture, type Observation } from './contract.ts'

export type AssertionId = (typeof ASSERTIONS)[number]

interface Content {
  title: string
  body: string
}

const EMPTY: Content = { title: '', body: '' }
const same = (left: Content, right: Content) => left.title === right.title && left.body === right.body
const pick = ({ title, body }: Content): Content => ({ title, body })
const stored = (observation: Observation, draftId: string) => observation.persisted[draftId] ?? EMPTY

/** Whether a new session shows exactly the fixture and nothing left over from another one. */
export function isBaseline(fixture: Fixture, { screen, persisted, writes }: Observation): boolean {
  const matches = (draftId: string, saved: Content | null) => {
    const found = persisted[draftId]
    return saved === null ? found === null : !!found && same(found, saved)
  }
  const opened = fixture.drafts.find(({ draftId }) => draftId === fixture.openDraft)?.saved ?? EMPTY
  return writes === 0 && Object.keys(persisted).length === fixture.drafts.length
    && fixture.drafts.every(({ draftId, saved }) => matches(draftId, saved))
    && screen.draftId === fixture.openDraft && same(screen, opened)
}

export interface Verdict {
  /** The rules that this step gave a reason to check. */
  checked: AssertionId[]
  failure?: Failure
}

export function createChecker(fixture: Fixture) {
  const listed = new Set(['', ...fixture.inputs.title, ...fixture.inputs.body,
    ...fixture.drafts.flatMap(({ saved }) => (saved ? [saved.title, saved.body] : []))])
  /** A broken page could show anything, so a text that is not ours is described and not copied. */
  const safe = (text: string) => (listed.has(text) ? text : `[unlisted text, ${text.length} characters]`)
  const safeContent = ({ title, body }: Content): Facts => ({ title: safe(title), body: safe(body) })

  const saved = new Map(fixture.drafts.map((draft) => [draft.draftId, draft.saved ?? EMPTY]))
  /** Saves without an answer. Each may have been stored. */
  const maybe = new Map<string, Content[]>()
  const confirmed = new Set<string>()
  let draftId = fixture.openDraft
  let typed = pick(saved.get(draftId) ?? EMPTY)
  let allowed = true
  let writes = 0
  /** One save and its retries. They share one write. */
  let operation: { draftId: string; content: Content; writesBefore: number } | undefined

  const fail = (assertion: AssertionId, expected: Facts, visible: Facts, persisted: Facts): Verdict =>
    ({ checked: [assertion], failure: { assertion, draftId, expected, visible, persisted } })

  const checkSave = ({ screen: { message }, writes: now }: Observation): Verdict => {
    const before = writes
    if (operation?.draftId !== draftId || !same(operation.content, typed)) {
      operation = { draftId, content: { ...typed }, writesBefore: before }
    }
    const added = now - operation.writesBefore
    if (!allowed) {
      if (message === 'denied' && now === before) return { checked: ['refused-after-revocation'] }
      return fail('refused-after-revocation', { writes: 0, message: 'denied' }, { message }, { writes: now - before })
    }
    if (message === 'saved') {
      saved.set(draftId, operation.content)
      maybe.delete(draftId)
      confirmed.add(draftId)
      operation = undefined
      return added === 1 ? { checked: ['one-write-per-save'] } : fail('one-write-per-save', { writes: 1 }, { message }, { writes: added })
    }
    if (message === 'no_answer') {
      maybe.set(draftId, [...(maybe.get(draftId) ?? []), operation.content])
      return added === 0 || added === 1
        ? { checked: ['one-write-per-save'] } : fail('one-write-per-save', { writes: 1 }, { message }, { writes: added })
    }
    // Refused for another reason, so nothing may have been written.
    if (message !== 'denied') operation = undefined
    return now === before
      ? { checked: ['one-write-per-save'] } : fail('one-write-per-save', { writes: 0 }, { message }, { writes: now - before })
  }

  const checkOpened = (observation: Observation): Verdict => {
    const { screen } = observation
    draftId = screen.draftId
    typed = pick(screen)
    operation = undefined
    // Nothing was shown, so this says nothing about what was saved.
    if (screen.message === 'load_failed') return { checked: [] }
    const actual = stored(observation, draftId)
    const expected = maybe.get(draftId)?.find((content) => same(content, actual)) ?? saved.get(draftId) ?? EMPTY
    if (!same(screen, expected) || !same(actual, expected)) {
      return fail('saved-value-survives-reload', safeContent(expected), safeContent(screen), safeContent(actual))
    }
    saved.set(draftId, expected)
    maybe.delete(draftId)
    return { checked: confirmed.has(draftId) ? ['saved-value-survives-reload'] : [] }
  }

  return {
    after(action: Action, observation: Observation): Verdict {
      const isSave = action.kind === 'save' || action.kind === 'retry'
      if (!isSave && observation.writes !== writes) {
        return fail('one-write-per-save', { writes: 0 }, { message: observation.screen.message }, { writes: observation.writes - writes })
      }
      let verdict: Verdict = { checked: [] }
      if (isSave) verdict = checkSave(observation)
      else if (action.kind === 'reload' || action.kind === 'select-draft') verdict = checkOpened(observation)
      else if (action.kind === 'fill') typed = { ...typed, [action.field]: action.value }
      else if (action.kind === 'revoke') allowed = false
      else if (action.kind === 'grant') allowed = true
      writes = observation.writes
      return verdict
    },
  }
}
