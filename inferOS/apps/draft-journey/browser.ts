// The part of Playwright that is used here. inferOS/package.json does not list Playwright, so the package
// that does starts the journey and passes its Chromium in. See docs/browser-journey.md.

export interface Locator {
  count(): Promise<number>
  inputValue(): Promise<string>
  isEnabled(): Promise<boolean>
  textContent(): Promise<string | null>
  evaluate(expression: string): Promise<unknown>
}

interface Request {
  method(): string
  url(): string
}

interface Route {
  request(): Request
  continue(): Promise<void>
  abort(): Promise<void>
}

export interface Page {
  goto(url: string): Promise<unknown>
  reload(): Promise<unknown>
  getByRole(role: string, options?: { name: string; exact: true }): Locator
  evaluate(expression: string): Promise<unknown>
  waitForFunction(expression: string, argument: undefined, options: { timeout: number }): Promise<unknown>
  waitForResponse(matches: (response: { url(): string }) => boolean): Promise<{ finished(): Promise<unknown> }>
  waitForTimeout(milliseconds: number): Promise<void>
  screenshot(options: { path: string; animations: 'disabled' }): Promise<unknown>
  video(): { saveAs(path: string): Promise<void> } | null
  on(event: 'request', run: (request: Request) => void): unknown
  keyboard: { press(key: string): Promise<void>; type(text: string, options: { delay: number }): Promise<void> }
}

export interface Context {
  newPage(): Promise<Page>
  route(pattern: string, run: (route: Route) => Promise<void>): Promise<unknown>
  setDefaultTimeout(milliseconds: number): void
  close(): Promise<void>
}

interface Size {
  width: number
  height: number
}

export interface Browser {
  version(): string
  newContext(options: { viewport: Size; serviceWorkers: 'block'; recordVideo: { dir: string; size: Size } }): Promise<Context>
  close(): Promise<void>
}

/** Playwright's own `chromium`. */
export interface Chromium {
  launch(options: { executablePath?: string }): Promise<Browser>
}

/** Something the run needs is missing, so there is no verdict. This is never a pass. */
export class Unavailable extends Error {}

/** Starts the build that this Playwright was made for, unless told otherwise. Nothing is downloaded. */
export async function launchChromium(chromium: Chromium, executable?: string): Promise<Browser> {
  try {
    return await chromium.launch(executable === undefined ? {} : { executablePath: executable })
  } catch {
    throw new Unavailable('Chromium did not start. If it is missing, run pnpm --filter @gadgets/workshop-frontend exec playwright install chromium')
  }
}
