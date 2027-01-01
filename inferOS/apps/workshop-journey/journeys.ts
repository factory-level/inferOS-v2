import { find, hasFocus, visibleText, type GuardedBrowser, type Page } from './browser.ts'
import { FIXTURE, GADGET_FRAME, type JourneyId } from './feature-map.ts'
import { checkOneSave, countWrites, type FixtureState, type Observer } from './observer.ts'
import { Mismatch } from './outcome.ts'

export interface JourneyContext {
  browser: GuardedBrowser
  origin: string
  owner: string
  password: string
  /** Where the fixture Gadget is. */
  workspace: string
  /** Names this attempt in the text it types. */
  attemptId: string
  observer: Observer
  /** The fixture before the browser opened. */
  before: FixtureState
  /** Runs one named step and logs how it went. */
  step<T>(name: string, action: () => Promise<T>): Promise<T>
}

/** Drives each journey in the real page and then checks what was stored. Run them in map order. */
export const DRIVE: Record<JourneyId, (context: JourneyContext) => Promise<void>> = {
  'sign-in': signIn,
  workspace: createAndRename,
  chat: followUp,
  gadget: saveOnce,
  recovery: recover,
}

const workspaceTitle = (attemptId: string) => `Journey ${attemptId}`
const messages = (attemptId: string) => [`First note ${attemptId}`, `Second note ${attemptId}`] as const

export async function signIn({ browser: { page }, origin, owner, password, step }: Pick<JourneyContext,
  'browser' | 'origin' | 'owner' | 'password' | 'step'>): Promise<void> {
  await step('open the sign-in page with focus on Username', async () => {
    await page.goto(origin)
    await hasFocus(page, find(page, 'username'))
  })
  await step('see the error for a wrong password', async () => {
    await find(page, 'username').fill(owner)
    await find(page, 'password').fill(`not-${password}`)
    await find(page, 'password').press('Enter')
    await find(page, 'signInError').waitFor()
  })
  await step('sign in', async () => {
    await find(page, 'password').fill(password)
    await find(page, 'signIn').click()
    await find(page, 'signInError').waitFor({ state: 'hidden' })
  })
  await step('reach Home, through first-time setup if it is due', async () => {
    const next = find(page, 'setupNext')
    const finish = find(page, 'setupFinish')
    // The setup has four steps at most.
    for (let clicks = 0; clicks < 5; clicks += 1) {
      await find(page, 'home').or(next).or(finish).first().waitFor()
      if (await find(page, 'home').isVisible()) return
      await (await finish.isVisible() ? finish : next).click()
    }
    throw new Mismatch('first-time setup did not end')
  })
}

async function createAndRename({ browser: { page }, origin, attemptId, observer, step }: JourneyContext): Promise<void> {
  const [first] = messages(attemptId)
  const title = workspaceTitle(attemptId)
  const known = new Set(await step('count the workspaces through the API', () => observer.workspaceIds()))
  await step('send a first message with the keyboard, with no agent', async () => {
    await page.goto(origin)
    await chooseNoAgent(page)
    await find(page, 'newMessage').fill(first)
    await find(page, 'newMessage').press('Enter')
    await page.waitForURL(/\/workspace\/[^/?#]+/)
    await visibleText(page, first).waitFor()
  })
  await step('rename the workspace with the keyboard', async () => {
    await find(page, 'rename').press('Enter')
    // The title box has no accessible name, so the map can only require that focus moves into it.
    await page.locator('input:focus').waitFor()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.insertText(title)
    await page.keyboard.press('Enter')
    await find(page, 'rename').waitFor()
    await visibleText(page, title).waitFor()
  })
  await step('find one new workspace with that title through the API', async () => {
    const added = (await observer.workspaceIds()).filter((id) => !known.has(id))
    const [id] = added
    if (id === undefined || added.length !== 1) throw new Mismatch(`expected 1 new workspace, found ${added.length}`)
    const stored = await observer.workspace(id)
    if (stored.title !== title) throw new Mismatch('the stored title is not the one typed')
    checkMessages(stored.messages, [first])
  })
}

async function followUp({ browser: { page }, attemptId, observer, step }: JourneyContext): Promise<void> {
  const [first, second] = messages(attemptId)
  await step('send a second message with the pointer, with no agent', async () => {
    await chooseNoAgent(page)
    await find(page, 'followUp').fill(second)
    await find(page, 'send').click()
    await visibleText(page, second).waitFor()
  })
  await step('find both messages and no agent reply through the API', async () => {
    const id = /\/workspace\/([^/?#]+)/.exec(page.url())?.[1]
    if (id === undefined) throw new Mismatch('the page left the workspace')
    checkMessages((await observer.workspace(id)).messages, [first, second])
  })
}

async function saveOnce({ browser: { page }, origin, workspace, observer, before, step }: JourneyContext): Promise<void> {
  const shown = (value: string) => page.frameLocator(GADGET_FRAME).getByText(value, { exact: true }).waitFor()
  await step('open the Gadget and see the old value', async () => {
    await page.goto(`${origin}/workspace/${workspace}?chat=${before.chatId}`)
    await shown(FIXTURE.before.shown)
  })
  await step('change the value in the Code tab', async () => {
    await find(page, 'codeTab').click()
    await find(page, 'fixtureFile').click()
    await find(page, 'editor').click()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.insertText(FIXTURE.after.stored)
    // Shown once the server holds the edit, so Accept cannot overtake it.
    await find(page, 'pending').waitFor()
  })
  await step('accept once', async () => {
    await find(page, 'accept').click()
    await find(page, 'accepted').waitFor()
  })
  await step('reload and see the new value', async () => {
    await page.reload()
    await shown(FIXTURE.after.shown)
  })
  await step('find exactly one new revision through the API', async () => {
    checkOneSave(before, await observer.fixture())
  })
}

async function recover({ browser, origin, observer, before, step }: JourneyContext): Promise<void> {
  const { page } = browser
  const stored = await step('read the revisions through the API', () => observer.fixture())
  await step('lose the connection and get it back', async () => {
    await browser.cutConnection()
    await find(page, 'reconnecting').waitFor()
    browser.restoreConnection()
    await find(page, 'reconnecting').waitFor({ state: 'hidden' })
    await page.frameLocator(GADGET_FRAME).getByText(FIXTURE.after.shown, { exact: true }).waitFor()
  })
  await step('leave a bad link, whose error takes focus', async () => {
    // 22 characters, the length of a real link, and nobody's.
    await page.goto(`${origin}/workspace/${'0'.repeat(22)}`)
    await hasFocus(page, find(page, 'linkError'))
    await find(page, 'toWorkspaces').press('Enter')
    await page.waitForURL(/\/workspaces$/)
  })
  await step('find no further revision through the API', async () => {
    const after = await observer.fixture()
    if (after.head !== stored.head || countWrites(before, after) !== countWrites(before, stored)) {
      throw new Mismatch('recovering changed the stored Gadget')
    }
  })
}

/** Keeps every message between people, so a model in the instance's settings is never called. */
async function chooseNoAgent(page: Page): Promise<void> {
  const model = find(page, 'model')
  await model.waitFor()
  if ((await model.innerText()).trim() === 'No agent') return
  await model.click()
  await find(page, 'noAgent').click()
}

function checkMessages(stored: { text: string; mine: boolean }[], expected: string[]): void {
  const same = stored.length === expected.length && stored.every(({ text, mine }, index) => mine && text === expected[index])
  if (!same) throw new Mismatch(`expected ${expected.length} messages by one person, found ${stored.length} that differ`)
}
