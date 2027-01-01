import { CONTROLS, type ControlName } from './feature-map.ts'

/**
 * The parts of Playwright the driver uses. `@inferos/core` does not depend on Playwright, so the run
 * command passes it in from a package that does, and `self-check` proves these shapes in Chromium.
 */
export interface Playwright {
  chromium: { launch(options: { headless: boolean; args: string[]; env: Record<string, string> }): Promise<Browser> }
}
export interface Browser {
  version(): string
  newContext(options: { viewport: Size; serviceWorkers: 'block'; acceptDownloads: false }): Promise<Context>
  close(): Promise<void>
}
interface Size { width: number; height: number }
export interface Context {
  addInitScript(script: string): Promise<unknown>
  route(url: string, handler: (route: Route) => Promise<void>): Promise<unknown>
  routeWebSocket(url: RegExp, handler: (socket: Socket) => void): Promise<void>
  on(event: 'request', listener: (request: { url(): string }) => void): unknown
  newPage(): Promise<Page>
}
interface Route { request(): { url(): string }; continue(): Promise<void>; abort(): Promise<void> }
interface Socket { url(): string; connectToServer(): Socket; close(): Promise<void> }
interface NamedOptions { name?: string; exact?: boolean }
export interface Locator {
  selectOption(value: string): Promise<unknown>
  click(): Promise<void>
  fill(value: string): Promise<void>
  press(key: string): Promise<void>
  waitFor(options?: { state?: 'visible' | 'hidden' }): Promise<void>
  isVisible(): Promise<boolean>
  innerText(): Promise<string>
  first(): Locator
  filter(options: { visible: true }): Locator
  and(other: Locator): Locator
  or(other: Locator): Locator
}
export interface Page {
  close(): Promise<void>
  goto(url: string): Promise<unknown>
  reload(): Promise<unknown>
  url(): string
  waitForURL(url: RegExp): Promise<void>
  setDefaultTimeout(milliseconds: number): void
  getByRole(role: 'button' | 'textbox' | 'heading' | 'menuitem' | 'combobox' | 'radio', options?: NamedOptions): Locator
  getByLabel(text: string, options?: NamedOptions): Locator
  getByPlaceholder(text: string, options?: NamedOptions): Locator
  getByText(text: string, options?: NamedOptions): Locator
  locator(selector: string): Locator
  frameLocator(selector: string): {
    getByText(text: string, options?: NamedOptions): Locator
    getByRole(role: 'button' | 'heading', options?: NamedOptions): Locator
  }
  keyboard: { press(key: string): Promise<void>; insertText(text: string): Promise<void> }
  screenshot(options: { path: string }): Promise<unknown>
  screencast: { start(options: { path: string; size: Size }): Promise<unknown>; stop(): Promise<void> }
}

const VIEWPORT = { width: 1280, height: 800 }

/** Finds one control from the map. Playwright refuses to act when a name matches more than one. */
export function find(page: Page, name: ControlName): Locator {
  const control = CONTROLS[name]
  switch (control.by) {
    case 'role': return page.getByRole(control.role, 'name' in control ? { name: control.name, exact: true } : {})
    case 'label': return page.getByLabel(control.name, { exact: true })
    case 'placeholder': return page.getByPlaceholder(control.name, { exact: true })
    case 'text': return visibleText(page, control.name)
  }
}

/** The first visible element with exactly this text. The Workshop keeps hidden copies for phones. */
export const visibleText = (page: Page, text: string) => page.getByText(text, { exact: true }).filter({ visible: true }).first()

/** Resolves once `locator` is the element that has keyboard focus. */
export const hasFocus = (page: Page, locator: Locator) => locator.and(page.locator(':focus')).waitFor()

/** Faults planted in the browser, never in the Workshop. */
export const FAULTS = ['accept-unbound'] as const
export type Fault = (typeof FAULTS)[number]

// Breaks one binding: the button looks right and takes the click, and its handler never hears of it.
const ACCEPT_UNBOUND = `addEventListener('click', (event) => {
  const button = event.target instanceof Element ? event.target.closest('button') : null
  if (button?.textContent?.trim() === ${JSON.stringify(CONTROLS.accept.name)}) event.stopImmediatePropagation()
}, true)`

/** One Chromium that can only reach the manifest's instance. */
export interface GuardedBrowser {
  page: Page
  /** Another tab in this same disposable profile and network guard. */
  openTab(): Promise<Page>
  version: string
  /** Origins it was asked to reach and did not. Any entry fails the run. */
  blocked: ReadonlySet<string>
  cutConnection(): Promise<void>
  restoreConnection(): void
  close(): Promise<void>
}

/** Whether a request stays on the instance. Other ports on this machine are other instances. */
export function staysOnInstance(target: string, origin: string): boolean {
  const url = new URL(target)
  if (url.protocol === 'data:' || url.protocol === 'blob:' || url.protocol === 'about:') return true
  return url.origin === origin || url.origin === origin.replace(/^http:/, 'ws:')
}

export async function openGuarded(
  { chromium }: Playwright, origin: string, { fault, headed }: { fault: Fault | undefined; headed: boolean },
): Promise<GuardedBrowser> {
  const browser = await chromium.launch({
    headless: !headed,
    // Redirects skip `route`, so names other than loopback must not resolve either.
    args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE [::1]'],
    env: browserEnvironment(process.env),
  })
  try {
    const context = await browser.newContext({ viewport: VIEWPORT, serviceWorkers: 'block', acceptDownloads: false })
    const blocked = new Set<string>()
    const sockets = new Set<Socket>()
    let online = true
    const allows = (target: string) => {
      const allowed = staysOnInstance(target, origin)
      // The origin only: a path or query could carry data.
      if (!allowed) blocked.add(new URL(target).origin)
      return allowed
    }
    context.on('request', (request) => { allows(request.url()) })
    await context.route('**/*', (route) => allows(route.request().url()) && online ? route.continue() : route.abort())
    await context.routeWebSocket(/.*/, (socket) => {
      if (!allows(socket.url()) || !online) {
        void socket.close()
        return
      }
      sockets.add(socket).add(socket.connectToServer())
    })
    if (fault === 'accept-unbound') await context.addInitScript(ACCEPT_UNBOUND)
    return {
      page: await context.newPage(),
      openTab: () => context.newPage(),
      version: browser.version(),
      blocked,
      async cutConnection() {
        online = false
        await Promise.all([...sockets].map((socket) => socket.close()))
        sockets.clear()
      },
      restoreConnection() { online = true },
      close: () => browser.close(),
    }
  } catch (error) {
    await browser.close()
    throw error
  }
}

/** Starts and finishes a recording around `action`. Sign-in must be over before this is called. */
export async function record<T>(page: Page, path: string, action: () => Promise<T>): Promise<T> {
  await page.screencast.start({ path, size: VIEWPORT })
  try {
    return await action()
  } finally {
    await page.screencast.stop()
  }
}

/** The browser needs a display and a home folder, and none of the credentials in the shell. */
export function browserEnvironment(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const wanted = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR', 'PLAYWRIGHT_BROWSERS_PATH']
  return Object.fromEntries(wanted.flatMap((name) => env[name] === undefined ? [] : [[name, env[name]]]))
}
