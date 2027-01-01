import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { openGuarded, record, type Playwright } from '../workshop-journey/browser.ts'
import { signIn } from '../workshop-journey/journeys.ts'
import { readAnswer } from '../workshop-journey/observer.ts'
import { describeError, EXIT, Incomplete, Mismatch } from '../workshop-journey/outcome.ts'
import { demoTarget, newFixtureSpace } from '../workshop-journey/prepare.ts'
import { exercise, problem, type Stage } from './exercise.ts'
import { LIMIT_MS } from './panel.ts'
import { providers, requireDevelopment, type Mode } from './providers.ts'

const root = join(import.meta.dirname, '../../..')
const name = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9./:_-]{0,100}$/)

export function readOptions(args: string[]) {
  const { values } = parseArgs({
    args, options: {
      client: { type: 'string' }, model: { type: 'string' }, effort: { type: 'string' }, out: { type: 'string' },
      subscription: { type: 'boolean' }, headed: { type: 'boolean' }, manual: { type: 'boolean' }, interrupt: { type: 'boolean' },
    },
  })
  const mode: Mode = values.subscription ? 'subscription' : 'scripted'
  const client = z.enum(['codex', 'claude']).parse(values.client)
  const model = name.parse(values.model)
  const effort = z.enum(['minimal', 'low', 'medium', 'high', 'xhigh', 'max']).parse(values.effort)
  if (!values.out || (values.manual && !values.headed)) throw new Incomplete('choose a new output folder and use --headed for manual controls')
  return {
    mode, choice: { client, model, effort }, out: resolve(root, values.out),
    headed: !!values.headed, manual: !!values.manual, interrupt: !!values.interrupt,
  }
}

type Options = ReturnType<typeof readOptions>
type Target = Awaited<ReturnType<typeof demoTarget>>
type Inspect = () => Promise<Target>

/** No pending session may be resumed against a server that restarted, moved or changed owner. */
export function sameTarget(a: Target, b: Target) {
  if (a.runId !== b.runId || a.candidateCommit !== b.candidateCommit || a.owner !== b.owner || a.worktreeId !== b.worktreeId || a.url !== b.url) {
    throw new Incomplete('the Workshop instance changed')
  }
}

/** A real Workshop account in either mode. Only the proposal source changes. */
export async function demonstrate(options: Options, playwright: Playwright,
  inspect: Inspect = () => demoTarget(root, 'counter-demo-' + options.choice.client)) {
  requireDevelopment()
  const { out, choice, mode, headed } = options
  const initial = await inspect()
  const current = async () => sameTarget(initial, await inspect())
  const started = performance.now()
  const events: { elapsedMs: number; step: string }[] = []
  const elapsed = () => Math.round(performance.now() - started)
  const verified: Stage[] = []
  const event = (step: string) => events.push({ elapsedMs: elapsed(), step })
  const { runId, candidateCommit, worktreeId } = initial
  const plan = {
    runId, candidateCommit, worktreeId, choice, mode, startedAt: new Date().toISOString(),
    maxTurns: 2, maxMs: LIMIT_MS, increments: [1, 2], interrupt: options.interrupt,
  }
  const save = (file: string, value: unknown) => writeFileSync(join(out, file), JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
  mkdirSync(out, { mode: 0o700 })
  save('plan.json', plan)
  const signal = AbortSignal.timeout(LIMIT_MS)
  try {
    const adapters = await providers(mode, signal)
    const selected = adapters[choice.client]?.offer
    if (!selected || selected.exhausted || !selected.choices.some(c => c.id === choice.model && c.efforts.includes(choice.effort))) {
      throw new Incomplete('the selected client, model, quota or effort is unavailable')
    }
    await current()
    const space = await newFixtureSpace(initial)
    const { manifest, password, run } = space
    const message = 'Build a counter, then change one click to add two.'
    const chat = readAnswer(z.number().int().nonnegative(), await run(['open-workspace', manifest.workspace, 'new-chat', message, 'null', 'review']), 'counter chat')
    const browser = await openGuarded(playwright, manifest.url, { fault: undefined, headed })
    try {
      const page = browser.page
      page.setDefaultTimeout(30_000)
      await signIn({ browser, origin: manifest.url, owner: manifest.owner, password, step: async (_, job) => job() })
      await page.goto(manifest.url + '/workspace/' + manifest.workspace + '?chat=' + chat)
      await page.getByText(message, { exact: true }).waitFor()
      event('signed in to fresh chat')
      const modelSource = mode === 'scripted' ? 'fixture' : choice.client === 'claude' ? 'assistant messages' : 'thread/start'
      const proof = await record(page, join(out, 'counter.webm'), () =>
        exercise({
          ...options, page, openTab: browser.openTab, space, adapters, chat, signal, current, event,
          checkpoint(stage, receipt, client, seen) {
            save('saved-' + stage + '.json', {
              ...plan, status: 'saved', stage, receipt, seen, client, modelSource, elapsedMs: elapsed(),
            })
            verified.push(stage)
          },
        }))
      if (browser.blocked.size || signal.aborted) throw new Incomplete('the origin or time limit was exceeded')
      const result = {
        ...plan, ...proof, verified, modelSource, limitReachedAtSelection: selected.exhausted, paidExtras: selected.paidExtras,
        browser: browser.version, elapsedMs: elapsed(), events, blockedOrigins: browser.blocked.size, status: 'passed',
      }
      save('result.json', result)
      return result
    } finally {
      await browser.close()
    }
  } catch (error) {
    const status = error instanceof Mismatch ? 'failed' : 'incomplete'
    const finalRead = verified.includes('reload') ? 'verified' : 'unverified'
    save('failure.json', { ...plan, status, verified, finalRead, elapsedMs: elapsed(), events, problem: problem(error), reason: describeError(error) })
    throw error
  }
}

export async function main(args: string[], load: () => Promise<Playwright>) {
  try {
    const options = readOptions(args)
    if (options.mode === 'subscription') {
      console.log('Two remote turns at most. Account-level paid extras are unknown. No key or fallback will be used.')
    }
    const result = await demonstrate(options, await load())
    console.log(result.mode, result.selected.client, result.selected.resolved, result.status, result.receipts.map(r => r.revisions))
    return EXIT.passed
  } catch (error) {
    console.error('Counter demonstration:', problem(error), describeError(error))
    return error instanceof Mismatch ? EXIT.failed : EXIT.incomplete
  }
}
