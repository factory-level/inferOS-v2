import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Locator, Page } from '../workshop-journey/browser.ts'
import { Incomplete, Mismatch } from '../workshop-journey/outcome.ts'
import { CHAT, scriptedCli, WORKSPACE } from '../workshop-counter/scripted-cli.ts'
import { exercise, type Exercise } from './exercise.ts'
import { scripted } from './providers.ts'

// The picker has its own tests. Here it only passes on the approved choice.
vi.mock('./panel.ts', () => ({
  requirePage: () => {},
  showPicker: async () => ({
    select: async () => true,
    request: async (action: string, selection: unknown) => ({ action, selection, requestId: action }),
    report: async () => undefined, control: async () => undefined, announce: async () => undefined, close: async () => undefined,
  }),
}))

const origin = 'http://localhost:8980'
const choice = { client: 'codex', model: 'sample-codex', effort: 'low' } as const
const manifest = { url: origin, owner: 'demo01', runId: 'r1', worktreeId: 'work1', workspace: WORKSPACE, candidateCommit: 'a'.repeat(40) }

/** A page on which every control is there. What was stored is for the API reads to say. */
function readyPage(onReload = () => {}): Page {
  const locator: Locator = {
    selectOption: async () => undefined, click: async () => {}, fill: async () => {}, press: async () => {}, waitFor: async () => {},
    isVisible: async () => true, innerText: async () => '',
    first: () => locator, filter: () => locator, and: () => locator, or: () => locator,
  }
  const found = () => locator
  return {
    close: async () => {}, goto: async () => undefined, reload: async () => onReload(), waitForURL: async () => {}, setDefaultTimeout: () => {},
    url: () => `${origin}/workspace/${WORKSPACE}?chat=${CHAT}`,
    getByRole: found, getByLabel: found, getByPlaceholder: found, getByText: found, locator: found,
    frameLocator: () => ({ getByText: found, getByRole: found }),
    keyboard: { press: async () => {}, insertText: async () => {} },
    screenshot: async () => undefined, screencast: { start: async () => undefined, stop: async () => {} },
  }
}

let out: string
beforeEach(() => {
  out = mkdtempSync(join(tmpdir(), 'exercise-test-'))
  vi.stubEnv('WORKSHOP_ENVIRONMENT', 'test')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(out, { recursive: true, force: true })
})

/** Runs both scripted turns. `onReload` changes what the reads after the browser's reload will meet. */
function demo(onReload: (state: ReturnType<typeof scriptedCli>['state']) => void = () => {}) {
  const { state, run } = scriptedCli()
  const checkpoint = vi.fn<Exercise['checkpoint']>()
  const result = exercise({
    page: readyPage(() => onReload(state)), openTab: async () => readyPage(), space: { run, manifest, password: randomUUID() },
    adapters: { codex: scripted('codex'), claude: undefined }, chat: CHAT, choice, mode: 'scripted', manual: false,
    signal: new AbortController().signal, out, interrupt: false, current: async () => {}, event: () => {}, checkpoint,
  })
  return { state, result, proven: () => checkpoint.mock.calls.map(([stage, receipt]) => [stage, receipt.revisions, receipt.design.increment]) }
}

const SAVES = [['create', 2, 1], ['edit', 3, 2]]
const WRITES = ['create-gadget', 'submit-code-change', 'merge-changes', 'submit-code-change', 'merge-changes']

describe('what each read proves', () => {
  it('records both saves and the read after reload separately', async () => {
    const { state, result, proven } = demo()
    const { verifiedHead, revoked } = await result
    expect([verifiedHead, revoked]).toEqual([state.gadgets[0]?.commitId, 'refused'])
    expect(proven()).toEqual([...SAVES, ['reload', 3, 2]])
    expect(state.writes()).toEqual(WRITES)
  })

  it('keeps both saves and leaves the reload unproven when the last read cannot finish', async () => {
    const { state, result, proven } = demo((stored) => {
      stored.before = (command) => {
        if (command === 'subscribe-to-workpieces') throw new Incomplete('the Workshop CLI could not finish')
        return undefined
      }
    })
    await expect(result).rejects.toThrow(Incomplete)
    expect(proven()).toEqual(SAVES)
    expect(state.writes()).toEqual(WRITES)
    expect(state.calls.filter((args) => args[2] === 'subscribe-to-workpieces')).toHaveLength(6)
  })

  it('does not prove the reload when the API holds a different head from the saved one', async () => {
    const { result, proven } = demo((stored) => {
      const [gadget] = stored.gadgets
      if (gadget) gadget.commitId = stored.commit(new Map(stored.commits[0]?.files), [gadget.commitId])
    })
    await expect(result).rejects.toThrow(new Mismatch('reload did not preserve the stored revision'))
    expect(proven()).toEqual(SAVES)
  })
})
