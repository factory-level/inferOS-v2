import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import ts from 'typescript6'
import { startDraftScreen, type DraftScreen } from '../draft-screen/server.ts'
import { launchChromium, type Chromium, type Page } from './browser.ts'
import {
  CONTROL_IDS, CONTROLS, MESSAGES, messageOf, START, type ControlId, type ScreenState, type StateKey,
} from './feature-map.ts'
import { observe, readOutcomes, type Observer } from './observer.ts'

/** Mistakes planted in one disposable browser. No file is changed. */
export const PLANTS = ['detached-save', 'late-answer'] as const
export type Plant = (typeof PLANTS)[number]

/** Where the journey has to stop for each plant, and what the page then shows. */
export const CAUGHT: Readonly<Record<Plant, { step: string; message: ScreenState['message'] }>> = {
  'detached-save': { step: 'lost-answer', message: 'edited' },
  'late-answer': { step: 'late-answer-ignored', message: 'empty' },
}

interface Step {
  id: string
  elapsedMs: number
  expected: ScreenState
  observed: ScreenState
  differences: StateKey[]
}

export interface JourneyResult {
  status: 'passed' | 'failed'
  chromium: string
  steps: Step[]
  keys: number
  /** Requests to anywhere but this machine. Each was blocked. */
  foreignRequests: number
  elapsedMs: number
  captures: string[]
}

const VIEWPORT = { width: 800, height: 780 }
const FIRST = { title: 'D-17 Field notes', body: 'The site visit is complete.' }
const ELSEWHERE = { title: 'D-17 Field notes', body: 'Changed in another window.' }
const LATE_GUARD = 'if (view !== current) return\n'

/** Thrown after a step that differs, so that nothing after it can look right by accident. */
class Mismatch extends Error {}

const toModule = (source: string) => ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText

/** The page's source for the browser. One plant removes the line that drops late answers. */
export function pageSource(plant: Plant | undefined): (path: string, source: string) => string {
  return (path, source) => {
    if (plant !== 'late-answer' || !path.endsWith('client.ts')) return toModule(source)
    if (!source.includes(LATE_GUARD)) throw new Error('client.ts no longer holds the guard to remove')
    return toModule(source.replace(LATE_GUARD, '\n'))
  }
}

/** Drives the real page with the keyboard. Every step compares the page, the storage and the trace. */
export async function runJourney(
  chromium: Chromium, { out, plant, executable }: { out: string; plant?: Plant; executable?: string },
): Promise<JourneyResult> {
  const browser = await launchChromium(chromium, executable)
  const started = performance.now()
  const elapsed = () => Math.round(performance.now() - started)
  mkdirSync(out, { recursive: true })
  const scratch = mkdtempSync(join(tmpdir(), 'inferos-journey-'))
  const database = join(scratch, 'drafts.sqlite')
  const trace = join(scratch, 'decisions.jsonl')
  const result: JourneyResult = {
    status: 'passed', chromium: browser.version(), steps: [], keys: 0, foreignRequests: 0, elapsedMs: 0, captures: [],
  }
  let screen: DraftScreen | undefined
  let observer: Observer | undefined
  try {
    screen = await startDraftScreen({ database, trace, toJavaScript: pageSource(plant) })
    observer = observe(database)
    const { origin } = new URL(screen.url)
    const context = await browser.newContext({
      viewport: VIEWPORT, serviceWorkers: 'block', recordVideo: { dir: scratch, size: VIEWPORT },
    })
    context.setDefaultTimeout(5_000)
    await context.route('**/*', (route) => {
      if (new URL(route.request().url()).origin === origin) return route.continue()
      result.foreignRequests += 1
      return route.abort()
    })
    const page = await context.newPage()
    let sent = 0
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/save') sent += 1
    })
    const capture = async (name: string) => {
      await page.screenshot({ path: join(out, name), animations: 'disabled' })
      result.captures.push(name)
    }
    try {
      await steps({ page, screen, observer, trace, plant, result, elapsed, capture, sent: () => sent })
    } catch (error) {
      if (!(error instanceof Mismatch)) throw error
      result.status = 'failed'
      await capture('failure.png')
    } finally {
      const video = page.video()
      await context.close()
      if (video) {
        await video.saveAs(join(out, 'journey.webm'))
        result.captures.push('journey.webm')
      }
    }
  } finally {
    await browser.close()
    observer?.close()
    await screen?.close()
    rmSync(scratch, { recursive: true, force: true })
  }
  return { ...result, elapsedMs: elapsed() }
}

interface Drive {
  page: Page
  screen: DraftScreen
  observer: Observer
  trace: string
  plant: Plant | undefined
  result: JourneyResult
  elapsed: () => number
  capture: (name: string) => Promise<void>
  sent: () => number
}

const isStateKey = (key: string): key is StateKey => Object.hasOwn(START, key)

async function steps({ page, screen, observer, trace, plant, result, elapsed, capture, sent }: Drive): Promise<void> {
  const control = (id: ControlId) => page.getByRole(CONTROLS[id].role, { name: CONTROLS[id].name, exact: true })
  const region = async (role: 'status' | 'alert') => (await page.getByRole(role).textContent()) ?? ''
  const focus = async (): Promise<ScreenState['focus']> => {
    const id = await page.evaluate("document.activeElement === document.body ? 'page' : document.activeElement?.id")
    return id === 'page' ? id : CONTROL_IDS.find((known) => known === id) ?? 'other'
  }
  const press = async (...keys: string[]) => {
    for (const key of keys) {
      await page.keyboard.press(key)
      result.keys += 1
    }
  }
  const type = (text: string) => page.keyboard.type(text, { delay: 20 })

  let expected = START
  let fields = { title: '', body: '' }
  let stored: typeof FIRST | undefined
  const look = async (): Promise<ScreenState> => {
    const counts = await Promise.all(CONTROL_IDS.map(async (id) => ({ id, count: await control(id).count() })))
    const { draft, writes, receipts } = observer.read('D-17')
    return {
      message: messageOf(await region('status'), await region('alert')),
      focus: await focus(),
      draft: await control('draft').inputValue(),
      fieldsMatch: await control('title').inputValue() === fields.title && await control('body').inputValue() === fields.body,
      saveEnabled: await control('save').isEnabled(),
      retryOffered: counts.some(({ id, count }) => id === 'retry' && count === 1),
      controlsFound: counts.every(({ id, count }) => count === 1 || (id === 'retry' && count === 0)),
      sent: sent(),
      received: screen.saveRequests(),
      revision: draft?.revision ?? 0,
      storedMatches: draft?.title === stored?.title && draft?.body === stored?.body,
      writes,
      receipts,
      outcomes: readOutcomes(trace),
    }
  }
  const check = async (id: string, change: Partial<ScreenState>, photo?: string) => {
    expected = { ...expected, ...change }
    if (expected.message !== 'unexpected') {
      const { role, text } = MESSAGES[expected.message]
      // A timeout is not an error here: the comparison below says what was shown instead.
      await page.waitForFunction(
        `document.querySelector('[role=${role}]').textContent === ${JSON.stringify(text)}`, undefined, { timeout: 2_500 },
      ).catch(() => {})
    }
    const observed = await look()
    const seen = new Map<string, unknown>(Object.entries(observed))
    const differences = Object.entries(expected).filter(([key, value]) => !isDeepStrictEqual(value, seen.get(key)))
      .flatMap(([key]) => (isStateKey(key) ? [key] : []))
    result.steps.push({ id, elapsedMs: elapsed(), expected, observed, differences })
    if (differences.length > 0) throw new Mismatch(id)
    if (photo !== undefined) await capture(photo)
    // Long enough for a person to follow the recording.
    await page.waitForTimeout(500)
  }
  const ended = (reason: string, effects: number, linked = false) => [...expected.outcomes, { reason, effects, linked }]

  await page.goto(screen.url)
  await check('open', {})
  if (plant === 'detached-save') {
    await page.evaluate("document.getElementById('save').replaceWith(document.getElementById('save').cloneNode(true))")
  }

  // Save, lose the answer, get refused, recover.
  await press('Tab', 'Tab')
  await type(FIRST.title)
  await press('Tab')
  await type(FIRST.body)
  fields = FIRST
  await check('edit', { message: 'edited', focus: 'body' })
  screen.loseNextAnswer()
  stored = FIRST
  await press('Tab', 'Enter')
  await check('lost-answer', {
    message: 'lost', focus: 'retry', retryOffered: true, sent: 1, received: 1, revision: 1, writes: 1, receipts: 1,
    outcomes: ended('ok', 1),
  }, 'lost.png')
  screen.allow('ada', 'D-17', false)
  await press('Enter')
  await check('refused-after-revocation', { message: 'refused', sent: 2, received: 2, outcomes: ended('denied', 0, true) }, 'refused.png')
  screen.allow('ada', 'D-17', true)
  await press('Enter')
  await check('recovered', {
    message: 'saved', focus: 'save', retryOffered: false, sent: 3, received: 3, outcomes: ended('replayed', 0, true),
  }, 'recovered.png')
  await press('Tab', 'Enter')
  await check('reload-button', { message: 'opened-1', focus: 'reload' })

  // An answer for a draft that the person has left must change nothing.
  await press('Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab')
  const held = Promise.withResolvers<void>()
  const release = screen.holdNextLoad('D-18', held.resolve)
  try {
    await press('ArrowDown')
    await held.promise
    fields = { title: '', body: '' }
    await check('other-draft-opening', { message: 'opening', focus: 'draft', draft: 'D-18', saveEnabled: false })
    await press('ArrowUp')
    fields = FIRST
    await check('back-on-first-draft', { message: 'opened-1', draft: 'D-17', saveEnabled: true })
    const late = page.waitForResponse((response) => new URL(response.url()).pathname === '/drafts/D-18')
    release()
    await (await late).finished()
    await page.evaluate('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))')
    await check('late-answer-ignored', {}, 'late-answer.png')
  } finally {
    release()
  }
  await page.reload()
  await check('browser-reload', { focus: 'page' }, 'reloaded.png')

  // Somebody else saves first.
  await screen.saveElsewhere({ draftId: 'D-17', expectedRevision: 1, operationKey: 'op-elsewhere', ...ELSEWHERE })
  stored = ELSEWHERE
  await press('Tab', 'Tab', 'Tab', 'Control+End')
  await type(' Mine.')
  fields = { ...FIRST, body: `${FIRST.body} Mine.` }
  await check('edit-old-revision', { message: 'edited', focus: 'body', revision: 2, writes: 2, receipts: 2, outcomes: ended('ok', 1) })
  await press('Tab', 'Enter')
  await check('stale-refused', { message: 'stale', focus: 'reload', sent: 4, received: 4, outcomes: ended('stale_revision', 0) }, 'stale.png')
  await press('Enter')
  fields = ELSEWHERE
  await check('reloaded-latest', { message: 'opened-2' })

  await press('Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Control+A', 'Delete', 'Tab', 'Tab', 'Enter')
  fields = { ...ELSEWHERE, title: '' }
  await check('blank-title-refused', { message: 'blank', focus: 'title', sent: 5, received: 5, outcomes: ended('invalid_payload', 0) })

  // Ben may read this draft and may not save it.
  await page.goto(`${screen.url}?as=ben`)
  fields = ELSEWHERE
  await check('opened-by-ben', { message: 'opened-2', focus: 'page' })
  await press('Tab', 'Tab', 'Tab', 'Control+End')
  await type(' Ben.')
  fields = { ...ELSEWHERE, body: `${ELSEWHERE.body} Ben.` }
  await press('Tab', 'Enter')
  await check('ben-refused', {
    message: 'refused', focus: 'retry', retryOffered: true, sent: 6, received: 6, outcomes: ended('denied', 0),
  }, 'ben-refused.png')
}
