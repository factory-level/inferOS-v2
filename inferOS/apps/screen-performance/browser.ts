/** Opens the optimized draft page in Chromium, saves with the keyboard and reloads. See docs/performance.md. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { createSqliteDrafts, openDraftDatabase } from '../../infra/drafts/sqlite.ts'
import { inTemporaryFolder, startRecord } from '../../infra/performance/machine.ts'
import { formatJudgement, judge, type OperationRecord, type RunRecord } from '../../libs/performance-budget/index.ts'
import { startDraftScreen, type DraftScreen } from '../draft-screen/server.ts'
import { browserBudget } from './budgets.ts'
import { buildPage, PAGE_FAULTS, type BuiltPage, type PageFault } from './bundle.ts'

/**
 * The parts of Playwright used here. `@inferos/core` does not depend on Playwright, so the command
 * passes it in from a package that does.
 */
export interface Chromium {
  launch(options: { headless: boolean }): Promise<Browser>
}
interface Browser {
  version(): string
  newContext(options: { viewport: { width: number; height: number }; reducedMotion: 'reduce'; serviceWorkers: 'block' }): Promise<Context>
  close(): Promise<void>
}
interface Context {
  addInitScript(script: string): Promise<unknown>
  newPage(): Promise<Page>
  tracing: { start(options: { screenshots: boolean; snapshots: boolean }): Promise<unknown>; stop(options: { path: string }): Promise<void> }
  close(): Promise<void>
}
interface Locator {
  and(other: Locator): Locator
  filter(options: { hasText: string }): Locator
  waitFor(): Promise<void>
  count(): Promise<number>
  inputValue(): Promise<string>
}
interface Page {
  goto(url: string): Promise<unknown>
  reload(): Promise<unknown>
  setDefaultTimeout(milliseconds: number): void
  getByRole(role: 'combobox' | 'textbox' | 'button' | 'status', options?: { name: string; exact: true }): Locator
  locator(selector: string): Locator
  keyboard: { press(key: string): Promise<void>; insertText(text: string): Promise<void> }
  evaluate(expression: string): Promise<unknown>
  screenshot(options: { path: string }): Promise<unknown>
}

export const SETTINGS = {
  page: 'draft-screen, optimized', browser: 'chromium', headless: true, viewport: '1280x800', throttling: 'none',
  /** The server forbids caching, so a reload is warm only in the browser process. */
  httpCache: 'none', concurrency: 1, warmUp: 1, repetitions: 4, samples: 5, maxMs: 90_000,
}
const TITLE = 'Synthetic notes'
const BODY = 'Made-up text for a measurement.'

// Runs in the page before its own scripts. A string, because inferOS/ has no browser types.
const OBSERVE = `(() => {
  const seen = globalThis.__seen = { usableMs: null, layoutShift: 0, longTaskMs: 0, clickedAt: null, savedAt: null }
  new PerformanceObserver((list) => list.getEntries().forEach((entry) => {
    if (!entry.hadRecentInput) seen.layoutShift += entry.value
  })).observe({ type: 'layout-shift', buffered: true })
  new PerformanceObserver((list) => list.getEntries().forEach((entry) => {
    seen.longTaskMs += entry.duration
  })).observe({ type: 'longtask', buffered: true })
  addEventListener('click', (event) => { if (event.target.id === 'save') seen.clickedAt = event.timeStamp }, true)
  new MutationObserver(() => {
    const [save, title, status] = ['save', 'title', 'status'].map((id) => document.getElementById(id))
    if (seen.usableMs === null && save && !save.disabled && title && !title.readOnly) seen.usableMs = performance.now()
    if (seen.clickedAt !== null && seen.savedAt === null && status.textContent === 'Saved.') seen.savedAt = performance.now()
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
})()`

const READ_LOAD = `new Promise((resolve) => {
  const read = (paint) => resolve({
    firstPaintMs: paint.startTime, usableMs: __seen.usableMs, layoutShift: __seen.layoutShift, longTaskMs: __seen.longTaskMs,
    requests: 1 + performance.getEntriesByType('resource').length,
  })
  new PerformanceObserver((list, observer) => {
    const paint = list.getEntriesByName('first-contentful-paint')[0]
    if (paint) { observer.disconnect(); requestAnimationFrame(() => setTimeout(() => read(paint))) }
  }).observe({ type: 'paint', buffered: true })
})`

const amount = z.number().min(0)
const loadSeen = z.strictObject({ firstPaintMs: amount, usableMs: amount, layoutShift: amount, longTaskMs: amount, requests: amount })
const saveSeen = z.strictObject({ confirmMs: amount })

interface Journey {
  firstLoad: z.infer<typeof loadSeen>
  reload: z.infer<typeof loadSeen>
  save: { confirmMs: number; saveRequests: number }
}

type OperationName = 'first-load' | 'save' | 'reload'

/** A promise the page did not keep. Speed never makes up for one, so the run stops and fails. */
class Broken extends Error {
  readonly operation: OperationName
  constructor(operation: OperationName, message: string) {
    super(message)
    this.operation = operation
  }
}

interface Options {
  fault?: PageFault
  isolated?: boolean
  /** A new folder for a screenshot and a Playwright trace of one more journey, which is not measured. */
  evidence?: string
  command: string
}

export async function measureBrowser(chromium: Chromium | undefined, { fault, isolated = false, evidence, command }: Options): Promise<RunRecord> {
  const finish = startRecord(isolated)
  const record = (
    settings: RunRecord['workload']['settings'], reason: string | null, operations: OperationRecord[], kind: RunRecord['evidence'] = 'measured',
  ) => finish({
    evidence: kind, reason, owner: browserBudget.owner, trigger: 'browser', command,
    workload: { ...browserBudget.workload, settings }, operations,
  })
  if (chromium === undefined) return record(SETTINGS, 'no browser was connected', [], 'unavailable')
  const built = await buildPage(fault)
  const deadline = performance.now() + SETTINGS.maxMs
  const repetitions: Journey[][] = []
  let version = 'unknown'
  let reason: string | null = null
  let broken: Broken | undefined
  await inTemporaryFolder(async (folder) => {
    let journeys = 0
    for (let repetition = 0; repetition < SETTINGS.repetitions && reason === null; repetition += 1) {
      const browser = await chromium.launch({ headless: true })
      version = browser.version()
      const measured: Journey[] = []
      repetitions.push(measured)
      try {
        for (let call = 0; call < SETTINGS.warmUp + SETTINGS.samples; call += 1) {
          if (performance.now() >= deadline) {
            reason = `stopped at the ${SETTINGS.maxMs} ms ceiling`
            break
          }
          journeys += 1
          const journey = await travel(browser, built, join(folder, String(journeys)))
          if (call >= SETTINGS.warmUp) measured.push(journey)
        }
        if (evidence !== undefined && reason === null && repetition === SETTINGS.repetitions - 1) {
          await travel(browser, built, join(folder, 'evidence'), evidence)
        }
      } catch (error) {
        if (!(error instanceof Broken)) throw error
        broken = error
        reason = 'stopped at the first broken journey'
      } finally {
        await browser.close()
      }
    }
  })
  return record({ ...SETTINGS, browser: `chromium ${version}` }, reason, summarize(repetitions, broken))
}

/** One person, one fresh database: open the page, type and save with the keyboard, then reload. */
async function travel(browser: Browser, built: BuiltPage, database: string, evidence?: string): Promise<Journey> {
  const screen = await startDraftScreen({ database: `${database}.sqlite`, trace: `${database}.jsonl`, toJavaScript: () => '', built })
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block' })
  try {
    if (evidence !== undefined) await context.tracing.start({ screenshots: true, snapshots: true })
    await context.addInitScript(OBSERVE)
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    const journey = await walk(page, screen, `${database}.sqlite`)
    if (evidence !== undefined) {
      await page.screenshot({ path: join(evidence, 'reloaded.png') })
      await context.tracing.stop({ path: join(evidence, 'trace.zip') })
    }
    return journey
  } finally {
    await context.close()
    await screen.close()
  }
}

async function walk(page: Page, screen: DraftScreen, database: string): Promise<Journey> {
  const status = (text: string) => page.getByRole('status').filter({ hasText: text }).waitFor()
  // Finds the control by its accessible name, so a name that is lost or doubled is caught too.
  const expectFocus = async (during: OperationName, role: 'combobox' | 'textbox' | 'button', name: string) => {
    const focused = page.getByRole(role, { name, exact: true }).and(page.locator(':focus'))
    if (await focused.count() !== 1) throw new Broken(during, `the keyboard did not reach ${role} "${name}"`)
  }

  await page.goto(screen.url)
  await status('New draft.')
  const firstLoad = loadSeen.parse(await page.evaluate(READ_LOAD))

  await page.keyboard.press('Tab')
  await expectFocus('first-load', 'combobox', 'Draft')
  await page.keyboard.press('Tab')
  await expectFocus('first-load', 'textbox', 'Title')
  await page.keyboard.insertText(TITLE)
  await page.keyboard.press('Tab')
  await expectFocus('first-load', 'textbox', 'Body')
  await page.keyboard.insertText(BODY)
  await page.keyboard.press('Tab')
  await expectFocus('save', 'button', 'Save')
  await page.keyboard.press('Enter')
  await status('Saved.')
  await expectFocus('save', 'button', 'Save')
  const { confirmMs } = saveSeen.parse(await page.evaluate('({ confirmMs: __seen.savedAt - __seen.clickedAt })'))
  const saveRequests = screen.saveRequests()
  const stored = await readStored(database)
  if (stored?.revision !== 1 || stored.title !== TITLE || stored.body !== BODY) {
    throw new Broken('save', 'the database does not hold exactly one revision of the text')
  }

  await page.reload()
  await status('Opened. Revision 1.')
  const reload = loadSeen.parse(await page.evaluate(READ_LOAD))
  const shown = async (name: string) => page.getByRole('textbox', { name, exact: true }).inputValue()
  if (await shown('Title') !== TITLE || await shown('Body') !== BODY) throw new Broken('reload', 'the reloaded page shows other text')
  return { firstLoad, reload, save: { confirmMs, saveRequests } }
}

/** Asks through a connection of its own, so the page does not vouch for its own save. */
async function readStored(database: string) {
  const db = openDraftDatabase(database)
  try {
    return await createSqliteDrafts(db, { maySave: () => false }).loadDraft('D-17')
  } finally {
    db.close()
  }
}

function summarize(repetitions: readonly Journey[][], broken: Broken | undefined): OperationRecord[] {
  const attempts = repetitions.flat().length
  const operation = (name: OperationName, read: (journey: Journey) => Record<string, number>): OperationRecord => {
    const keys = Object.keys(repetitions.flat().slice(0, 1).map(read)[0] ?? {})
    return {
      operation: name, attempts, broken: broken?.operation === name ? [broken.message] : [],
      metrics: Object.fromEntries(keys.map((key) => [key, repetitions.map((journeys) => journeys.flatMap((journey) => read(journey)[key] ?? []))])),
    }
  }
  return [operation('first-load', ({ firstLoad }) => firstLoad), operation('save', ({ save }) => save), operation('reload', ({ reload }) => reload)]
}

/** The command line, with Playwright's `chromium` passed in. Returns the exit code: 0, 1 or 2. */
export async function run(chromium: Chromium | undefined, args: string[], print: (line: string) => void = console.log): Promise<number> {
  try {
    const { values } = parseArgs({ args, options: { fault: { type: 'string' }, isolated: { type: 'boolean' }, out: { type: 'string' } } })
    const fault = z.enum(PAGE_FAULTS).optional().parse(values.fault)
    if (values.out !== undefined) mkdirSync(values.out)
    const record = await measureBrowser(chromium, {
      ...(fault && { fault }), ...(values.out !== undefined && { evidence: values.out }), isolated: values.isolated ?? false,
      command: `screen-performance/browser.ts${fault ? ` --fault ${fault}` : ''}${values.isolated ? ' --isolated' : ''}, as in docs/performance.md`,
    })
    if (values.out !== undefined) writeFileSync(join(values.out, 'run.json'), `${JSON.stringify(record, undefined, 2)}\n`)
    const judgement = judge({ budget: browserBudget, candidate: record, baseline: undefined, scope: 'all' })
    print(formatJudgement(judgement, record, undefined))
    return { passed: 0, failed: 1, inconclusive: 2 }[judgement.verdict]
  } catch (error) {
    print(`could not run: ${error instanceof Error ? error.message : String(error)}`)
    return 2
  }
}
