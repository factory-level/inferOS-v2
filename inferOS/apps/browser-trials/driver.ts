/** Drives one seeded Workshop attempt in its own Chromium, through the Workshop journey's controls. */
import { z } from 'zod'
import { fingerprint } from '../trial-replay/contract.ts'
import { find, hasFocus, openGuarded, type Locator, type Page, type Playwright } from '../workshop-journey/browser.ts'
import { FIXTURE, GADGET_FRAME } from '../workshop-journey/feature-map.ts'
import { DRIVE } from '../workshop-journey/journeys.ts'
import type { Manifest } from '../workshop-journey/manifest.ts'
import { countWrites, type Observer } from '../workshop-journey/observer.ts'
import { Incomplete } from '../workshop-journey/outcome.ts'
import type { Action, Build, FaultName, State } from './contract.ts'

/** One fresh, seeded workspace. It is used for one run and never again. */
export interface Attempt {
  manifest: Manifest
  password: string
  /** Reads what is stored without the browser. */
  observer: Observer
  /** Called after the browser has closed and nothing will read the attempt again. */
  release?: () => Promise<void>
}

export interface Session {
  build: Build
  browser: string
  /** Returns `unavailable`, and does nothing, when the page does not offer the action now. */
  perform(action: Action): Promise<'performed' | 'unavailable'>
  /** What the page shows and what the API has stored. Call it right after a reload. */
  inspect(): Promise<State>
  /** Origins the page tried to reach and could not. */
  blocked: ReadonlySet<string>
  close(): Promise<void>
}

export interface Driver {
  /** Closes the browser when `signal` aborts, even halfway through opening. */
  open(attempt: Attempt, fault: FaultName, signal: AbortSignal): Promise<Session>
}

export interface DriverOptions {
  headed?: boolean
  /** How long a required state may take. */
  timeout?: number
  /** How long to wait for a state that a broken build may never show. */
  settle?: number
}

export function workshopDriver(playwright: () => Promise<Playwright>, options: DriverOptions = {}): Driver {
  const { headed = false, timeout = 20_000, settle = 5_000 } = options
  return {
    async open({ manifest, password, observer }, fault, signal) {
      const before = await observer.fixture()
      if (before.value !== 'before' || before.pending) throw new Incomplete('the fixture is not as seeded; use a new workspace')
      const build = { commit: manifest.candidateCommit, page: await readPage(manifest.url, signal) }
      const library = await playwright().catch(() => { throw new Incomplete('Playwright could not be loaded; use the documented command') })
      signal.throwIfAborted()
      const guarded = await openGuarded(library, manifest.url, { fault: fault === 'none' ? undefined : fault, headed })
        .catch(() => { throw new Incomplete('Chromium could not start') })
      const close = () => guarded.close()
      const stop = () => void close().catch(() => {})
      signal.addEventListener('abort', stop, { once: true })
      try {
        signal.throwIfAborted()
        guarded.page.setDefaultTimeout(timeout)
        await DRIVE['sign-in']({
          browser: guarded, origin: manifest.url, owner: manifest.owner, password, workspace: manifest.workspace,
          attemptId: manifest.runId, observer, before, step: (_, action) => action(),
        })
        const screen = createScreen(guarded.page, `${manifest.url}/workspace/${manifest.workspace}?chat=${before.chatId}`, { timeout, settle })
        await screen.open()
        if (await screen.value() !== 'before') throw new Incomplete('the page does not show the seeded value')
        return {
          build, browser: guarded.version, blocked: guarded.blocked, close,
          async perform(action) {
            const { page } = guarded
            switch (action.kind) {
              case 'edit': return screen.edit()
              case 'accept': return screen.accept(action.via)
              case 'accept-and-drop-reply':
                if (await screen.accept('unanswered') === 'unavailable') return 'unavailable'
                await guarded.cutConnection()
                await comeBack()
                break
              case 'reload':
                await page.reload()
                await screen.settled()
                break
              case 'reconnect':
                await guarded.cutConnection()
                await comeBack()
                break
              case 'leave-and-return':
                await page.goto(`${manifest.url}/workspaces`)
                await screen.open()
                break
              case 'bad-link':
                // 22 characters, the length of a real link, and nobody's.
                await page.goto(`${manifest.url}/workspace/${'0'.repeat(22)}`)
                await hasFocus(page, find(page, 'linkError'))
                await find(page, 'toWorkspaces').press('Enter')
                await page.waitForURL(/\/workspaces$/)
                await screen.open()
                break
            }
            return 'performed'
          },
          async inspect() {
            const visible = { value: await screen.value(), pending: await find(guarded.page, 'pending').isVisible() }
            const after = await observer.fixture()
            return { visible, persisted: { value: after.value, pending: after.pending, writes: countWrites(before, after) } }
          },
        }
      } catch (error) {
        await close()
        throw error
      }

      async function comeBack() {
        try {
          await find(guarded.page, 'reconnecting').waitFor()
        } finally {
          guarded.restoreConnection()
        }
        await find(guarded.page, 'reconnecting').waitFor({ state: 'hidden' })
      }
    },
  }
}

/** The Gadget's page. It remembers what was done only to know what is worth waiting for. */
function createScreen(page: Page, url: string, { timeout, settle }: { timeout: number; settle: number }) {
  const shows = (value: string) => page.frameLocator(GADGET_FRAME).getByText(value, { exact: true })
  const [before, after] = [shows(FIXTURE.before.shown), shows(FIXTURE.after.shown)]
  const pending = find(page, 'pending')
  let isEdited = false
  let isAccepted = false
  /** Accepted, but the answer was dropped. */
  let isUnsure = false

  /** Whether the locator appears soon. Not appearing is an observation and not an error. */
  const appears = async (locator: Locator, limit: number) => {
    page.setDefaultTimeout(limit)
    try {
      await locator.waitFor()
      return true
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') return false
      throw error
    } finally {
      page.setDefaultTimeout(timeout)
    }
  }

  const screen = {
    async open() {
      await page.goto(url)
      await screen.settled()
    },
    async settled() {
      await appears(before.or(after).first(), timeout)
      if (isEdited) await appears(after, settle)
      if (isEdited && !isAccepted) await appears(pending, settle)
    },
    async value(): Promise<State['visible']['value']> {
      if (await after.isVisible()) return 'after'
      return await before.isVisible() ? 'before' : 'neither'
    },
    async edit() {
      if (isAccepted || isUnsure || await pending.isVisible()) return 'unavailable' as const
      await find(page, 'codeTab').click()
      await find(page, 'fixtureFile').click()
      await find(page, 'editor').click()
      await page.keyboard.press('ControlOrMeta+A')
      await page.keyboard.insertText(FIXTURE.after.stored)
      // Shown once the server holds the edit, so Accept cannot overtake it.
      await pending.waitFor()
      isEdited = true
      return 'performed' as const
    },
    async accept(how: 'click' | 'keyboard' | 'unanswered') {
      if (!await pending.isVisible()) return 'unavailable' as const
      const button = find(page, 'accept')
      // Accept is disabled for a moment after a reconnect. A click waits for that to end, but a key press would be lost.
      await (how === 'keyboard' ? button.and(page.locator(':enabled')).press('Enter') : button.click())
      if (how === 'unanswered') isUnsure = true
      else isAccepted = await appears(find(page, 'accepted'), settle)
      return 'performed' as const
    },
  }
  return screen
}

const versionSchema = z.object({ assets: z.string().nullable() })

/** Identifies the frontend that is being served. Redirects are refused, because one could lead elsewhere. */
async function readPage(origin: string, signal: AbortSignal): Promise<string> {
  const read = async (path: string) => {
    const response = await fetch(`${origin}${path}`, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) })
    if (!response.ok) throw new Error('not served')
    return response.text()
  }
  try {
    const [page, version] = await Promise.all([read('/'), read('/api/version')])
    return fingerprint([page, readAssets(version)])
  } catch {
    throw new Incomplete('the instance does not serve its page')
  }
}

/** The backend's own version is left out, because a restart may change it. */
function readAssets(text: string): string | null {
  try {
    const answer: unknown = JSON.parse(text)
    return versionSchema.parse(answer).assets
  } catch {
    return null
  }
}
