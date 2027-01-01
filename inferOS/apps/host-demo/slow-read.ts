import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createServer, request, type IncomingMessage } from 'node:http'
import { join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { z } from 'zod'
import type { Playwright } from '../workshop-journey/browser.ts'
import { listGadgets } from '../workshop-journey/observer.ts'
import { describeError, EXIT, Incomplete, Mismatch, parseJson } from '../workshop-journey/outcome.ts'
import { demoTarget, newFixtureSpace } from '../workshop-journey/prepare.ts'
import { seedFixture } from '../workshop-journey/seed.ts'
import { demonstrate, readOptions } from './main.ts'
import { requireDevelopment } from './providers.ts'

const root = join(import.meta.dirname, '../../..')
/** Past the old budget and within the new one, then past both. */
const SLOW_MS = 4_000
const STUCK_MS = 12_000
const OLD_BUDGET = '3'

/** Stands in front of one Workshop and holds back API connections, but never the browser's. */
async function delayReads(target: string, delay: () => number) {
  const { host, port, hostname } = new URL(target)
  const forward = (from: IncomingMessage) => request({
    hostname, port, method: from.method, path: from.url,
    headers: { ...from.headers, host, ...(from.headers.origin === undefined ? {} : { origin: target }) },
  })
  const server = createServer((from, to) => {
    const sent = forward(from)
    sent.on('response', (answer) => { to.writeHead(answer.statusCode ?? 502, answer.rawHeaders); answer.pipe(to) })
    sent.on('error', () => to.destroy())
    from.pipe(sent)
  })
  server.on('upgrade', (from, socket) => {
    const browser = from.headers['user-agent']?.startsWith('Mozilla/') ?? false
    const sent = forward(from)
    socket.on('error', () => sent.destroy())
    sent.on('error', () => socket.destroy())
    sent.on('upgrade', (answer, upstream) => {
      const headers = Object.entries(answer.headers).map(([name, value]) => `${name}: ${String(value)}\r\n`).join('')
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${headers}\r\n`)
      upstream.on('error', () => socket.destroy())
      socket.on('error', () => upstream.destroy())
      upstream.pipe(socket).pipe(upstream)
    })
    void pause(browser ? 0 : delay()).then(() => sent.end())
  })
  await new Promise<void>((ready) => { server.listen(0, '127.0.0.1', ready) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Incomplete('the delay proxy has no port')
  return {
    url: `http://${hostname}:${address.port}`,
    [Symbol.dispose]() { server.close(); server.closeAllConnections() },
  }
}

const failure = z.object({ status: z.string(), verified: z.array(z.string()), finalRead: z.string(), reason: z.string() })

/** Compares the two budgets on a real Workshop, then runs the scripted demo with a slow and a stuck final read. */
export async function main([folder]: string[], load: () => Promise<Playwright>) {
  try {
    requireDevelopment()
    if (!folder) throw new Incomplete('name a new output folder')
    const out = resolve(root, folder)
    mkdirSync(out, { mode: 0o700 })
    const inspect = () => demoTarget(root, 'counter-demo-codex')
    const instance = await inspect()

    let hold = 0
    using direct = await delayReads(instance.url, () => hold)
    const { manifest, run } = await newFixtureSpace({ ...instance, url: direct.url })
    await seedFixture(manifest, run)
    const [before] = await listGadgets(run, manifest.workspace)
    hold = SLOW_MS
    const old = await run(['open-workspace', manifest.workspace, 'subscribe-to-workpieces', '--timeout', OLD_BUDGET])
      .then(() => 'finished', describeError)
    const [after] = await listGadgets(run, manifest.workspace)
    if (old === 'finished' || !before || after?.head !== before.head) throw new Mismatch('the two read budgets did not differ as expected')
    console.log(JSON.stringify({ case: 'budgets', delayMs: SLOW_MS, oldBudget: old, newBudget: 'same head' }))

    const playwright = await load()
    const demo = async (name: string, delayMs: number) => {
      const proof = join(out, name)
      // The delay starts once the edit is proved, so only the reads after the reload meet it.
      using slow = await delayReads(instance.url, () => existsSync(join(proof, 'saved-edit.json')) ? delayMs : 0)
      const options = readOptions(['--client', 'codex', '--model', 'sample-codex', '--effort', 'low', '--out', proof])
      const outcome = await demonstrate(options, playwright, async () => ({ ...await inspect(), url: slow.url }))
        .then(({ status, verified }) => ({ status, verified }), () => failure.parse(parseJson(readFileSync(join(proof, 'failure.json'), 'utf8'), 'failure')))
      console.log(JSON.stringify({ case: name, delayMs, ...outcome }))
      return outcome
    }
    const slow = await demo('slow', SLOW_MS)
    const stuck = await demo('stuck', STUCK_MS)
    if (slow.status !== 'passed' || slow.verified.join() !== 'create,edit,reload'
      || stuck.status !== 'incomplete' || stuck.verified.join() !== 'create,edit') {
      throw new Mismatch('a delayed final read was not reported as expected')
    }
    return EXIT.passed
  } catch (error) {
    console.error('Slow read:', describeError(error))
    return error instanceof Mismatch ? EXIT.failed : EXIT.incomplete
  }
}
