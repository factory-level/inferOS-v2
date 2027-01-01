import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openGuarded, record, type Fault, type GuardedBrowser, type Playwright } from './browser.ts'
import { CONTROLS, FIXTURE, JOURNEY_IDS, JOURNEYS, MAP_VERSION, type JourneyId } from './feature-map.ts'
import { DRIVE } from './journeys.ts'
import type { Manifest } from './manifest.ts'
import { countWrites, type FixtureState, type Observer } from './observer.ts'
import { describeError, EXIT, Incomplete, Mismatch } from './outcome.ts'

/** A `stand-in` result tests the driver. It says nothing about the Workshop. */
export type Surface = 'workshop' | 'stand-in'

export interface RunOptions {
  manifest: Manifest
  password: string
  observer: Observer
  /** Reads a second instance, which the run must leave as it was. */
  control?: Observer | undefined
  surface: Surface
  fault?: Fault | undefined
  headed?: boolean
  /** A new or empty folder for the evidence. */
  out: string
  playwright: () => Promise<Playwright>
  /** Confirms, after the run, that the instance still is a clean build of the manifest's commit. */
  confirmBuild?: (() => Promise<boolean>) | undefined
  /** How long each browser wait may take. */
  timeout?: number
}

export interface StepResult { journey: JourneyId; step: string; outcome: 'passed' | 'failed' | 'incomplete'; elapsedMs: number; reason?: string }

export interface Result {
  status: keyof typeof EXIT
  reason?: string
  /** Set when a fault was planted: whether the journey noticed it. */
  faultNoticed?: boolean
  surface: Surface
  attemptId: string
  startedAt: string
  finishedAt: string
  /** From the manifest. `candidateCommit` is what the manifest claims; the Workshop does not report it. */
  instance: Manifest
  /** `launched` if the launcher confirmed that commit and a clean worktree. `claimed` if only the manifest says so. */
  build: 'launched' | 'claimed'
  browser?: string
  agent: 'none'
  elapsedMs: number
  steps: StepResult[]
  before?: Observation
  after?: Observation
  writes?: number
  secondInstance: 'unchanged' | 'changed' | 'not checked'
  blockedOrigins: string[]
  artifacts: string[]
}

interface Observation { value: FixtureState['value']; head: string; revisions: number }
const summarize = ({ value, head, revisions }: FixtureState): Observation => ({ value, head, revisions: revisions.length })

/** What a run is held to, and the digest that pins it. */
export function planOf() {
  const plan = { mapVersion: MAP_VERSION, controls: CONTROLS, journeys: JOURNEYS, fixture: FIXTURE }
  return { digest: digestOf(plan), ...plan }
}
export const digestOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** Runs every journey against one instance, writes the evidence and returns what happened. */
export async function runJourneys(options: RunOptions): Promise<Result> {
  const { manifest, surface, fault, out } = options
  if (existsSync(out) && readdirSync(out).length > 0) throw new Incomplete('the evidence folder is not empty')
  mkdirSync(out, { recursive: true })
  const startedAt = performance.now()
  const began = new Date().toISOString()
  const result: Result = {
    status: 'incomplete', surface, attemptId: randomUUID().slice(0, 8), startedAt: began, finishedAt: began,
    instance: manifest, build: 'claimed', agent: 'none',
    elapsedMs: 0, steps: [], secondInstance: 'not checked', blockedOrigins: [], artifacts: [],
  }
  // Written first, so the expected result cannot be fitted to what was observed.
  save(out, 'plan.json', {
    caseId: `workshop-journey@${MAP_VERSION}`, attemptId: result.attemptId, fault: fault ?? 'none', surface, ...planOf(),
  })
  try {
    await attempt(options, result)
    if (result.secondInstance === 'changed') throw new Mismatch('the second instance changed')
    if (result.blockedOrigins.length > 0) throw new Mismatch('the page tried to reach another origin')
    result.status = 'passed'
  } catch (error) {
    result.status = error instanceof Incomplete ? 'incomplete' : 'failed'
    result.reason = describeError(error)
  }
  if (fault !== undefined) {
    result.faultNoticed = noticedDisconnectedSave(result)
    if (result.status === 'passed') Object.assign(result, { status: 'incomplete', reason: 'the planted fault was not noticed' })
  }
  if (await options.confirmBuild?.().catch(() => false)) result.build = 'launched'
  result.finishedAt = new Date().toISOString()
  result.elapsedMs = Math.round(performance.now() - startedAt)
  save(out, 'result.json', result)
  return result
}

/** A broken fixture, changed control or unrelated browser failure is never proof of this fault. */
export function noticedDisconnectedSave(result: Result): boolean {
  const last = result.steps.at(-1)
  return result.status === 'failed' && last?.journey === 'gadget' && last.step === 'accept once' && last.outcome === 'failed'
    && result.before?.value === 'before' && result.after?.value === 'before' && result.writes === 0
    && result.after.head === result.before.head && result.after.revisions === result.before.revisions
    && result.blockedOrigins.length === 0 && result.secondInstance !== 'changed'
}

async function attempt(options: RunOptions, result: Result): Promise<void> {
  const { manifest, observer, control, fault, headed = false, timeout = 20_000 } = options
  const before = await observer.fixture()
  result.before = summarize(before)
  if (before.value !== 'before' || before.pending) throw new Incomplete('the fixture is not as seeded; use a new workspace')
  const controlBefore = control === undefined ? undefined : JSON.stringify([await control.workspaceIds(), await control.fixture()])

  let playwright: Playwright
  try {
    playwright = await options.playwright()
  } catch {
    throw new Incomplete('Playwright could not be loaded; use the documented command')
  }
  let browser: GuardedBrowser
  try {
    browser = await openGuarded(playwright, manifest.url, { fault, headed })
  } catch {
    throw new Incomplete('Chromium could not start')
  }
  result.browser = browser.version
  browser.page.setDefaultTimeout(timeout)
  try {
    await drive(options, result, browser, before)
  } finally {
    await browser.close()
    result.blockedOrigins = [...browser.blocked]
    // Read again even after a failure: that is when the stored state matters most.
    const after = await observer.fixture()
    result.after = summarize(after)
    result.writes = countWrites(before, after)
    if (control !== undefined) {
      const same = JSON.stringify([await control.workspaceIds(), await control.fixture()]) === controlBefore
      result.secondInstance = same ? 'unchanged' : 'changed'
    }
  }
}

async function drive(options: RunOptions, result: Result, browser: GuardedBrowser, before: FixtureState): Promise<void> {
  const { manifest: { url, owner, workspace }, password, observer, out } = options
  const [signIn, ...rest] = JOURNEY_IDS
  const play = (journey: JourneyId) => DRIVE[journey]({
    browser, origin: url, owner, password, workspace, attemptId: result.attemptId, observer, before,
    step: (name, action) => logged(result.steps, journey, name, action),
  })
  const shoot = async (name: string) => {
    await browser.page.screenshot({ path: join(out, name) })
    result.artifacts.push(name)
  }
  // Nothing is captured until the password has left the screen.
  await play(signIn)
  result.artifacts.push('journey.webm')
  await record(browser.page, join(out, 'journey.webm'), async () => {
    for (const journey of rest) {
      try {
        await play(journey)
        await shoot(`${journey}.png`)
      } catch (error) {
        await shoot('failure.png').catch(() => undefined)
        throw error
      }
    }
  })
}

async function logged<T>(steps: StepResult[], journey: JourneyId, step: string, action: () => Promise<T>): Promise<T> {
  const startedAt = performance.now()
  const log = (outcome: StepResult['outcome'], reason?: string) => {
    steps.push({ journey, step, outcome, elapsedMs: Math.round(performance.now() - startedAt), ...(reason === undefined ? {} : { reason }) })
  }
  try {
    const value = await action()
    log('passed')
    return value
  } catch (error) {
    log(error instanceof Incomplete ? 'incomplete' : 'failed', describeError(error))
    throw error
  }
}

const save = (out: string, name: string, value: unknown) => writeFileSync(join(out, name), `${JSON.stringify(value, null, 2)}\n`)
