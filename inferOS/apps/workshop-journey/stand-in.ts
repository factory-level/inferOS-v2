import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { json } from 'node:stream/consumers'
import { z } from 'zod'
import { FIXTURE } from './feature-map.ts'
import type { Manifest } from './manifest.ts'
import { whichValue, type Observer } from './observer.ts'

const input = z.object({
  id: z.string(), user: z.string(), password: z.string(), text: z.string(), title: z.string(),
}).partial()

interface Space { title: string; messages: string[]; file?: string; draft?: string; commits: string[] }

export interface StandIn {
  manifest: Manifest
  password: string
  observer: Observer
  close(): Promise<void>
}

/** A small loopback server with the map's controls. It checks the driver, never the Workshop. */
export async function startStandIn({ strayRequest = false } = {}): Promise<StandIn> {
  const password = randomUUID()
  const fixtureId = randomUUID()
  const spaces = new Map<string, Space>([[fixtureId, {
    title: 'Fixture', messages: [], file: FIXTURE.before.stored, commits: [newCommit()],
  }]])
  const page = readFileSync(join(import.meta.dirname, 'stand-in.html'), 'utf8')
  // Port 9 discards. The guard has to stop this request before it leaves the browser.
  const html = strayRequest ? page.replace('</html>', '<img src="http://127.0.0.1:9/stray" alt=""></html>') : page

  const answer = (path: string, { id = '', user, password: typed, text = '', title = '' }: z.infer<typeof input>): unknown => {
    if (path === '/sign-in') return { ok: user === OWNER && typed === password }
    if (path === '/new') {
      const created = randomUUID()
      spaces.set(created, { title: 'Untitled', messages: [text], commits: [] })
      return { id: created }
    }
    const space = spaces.get(id)
    if (space === undefined) return {}
    if (path === '/rename') space.title = title
    if (path === '/say') space.messages.push(text)
    if (path === '/draft') space.draft = text
    if (path === '/accept' && space.draft !== undefined) {
      space.file = space.draft
      delete space.draft
      space.commits.unshift(newCommit())
    }
    return space
  }

  const server = createServer((request, response) => {
    void (async () => {
      if (request.method !== 'POST') {
        response.setHeader('content-type', 'text/html; charset=utf-8').end(html)
        return
      }
      response.end(JSON.stringify(answer(request.url ?? '', input.parse(await json(request)))))
    })().catch(() => response.destroy())
  })
  const sockets = new Set<Duplex>()
  server.on('upgrade', (request, socket) => {
    sockets.add(socket.on('error', () => undefined))
    acceptWebSocket(request, socket)
  })
  await once(server.listen(0, '127.0.0.1'), 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('the stand-in has no port')

  return {
    password,
    manifest: {
      runId: 'self-check', worktreeId: 'stand-in', owner: OWNER, workspace: fixtureId,
      url: `http://127.0.0.1:${address.port}`, candidateCommit: '0'.repeat(40),
    },
    observer: {
      workspaceIds: () => Promise.resolve([...spaces.keys()]),
      workspace: (id) => {
        const { title = '', messages = [] } = spaces.get(id) ?? {}
        return Promise.resolve({ title, messages: messages.map((text) => ({ text, mine: true })) })
      },
      fixture: () => {
        const { commits = [], file, draft } = spaces.get(fixtureId) ?? {}
        return Promise.resolve({
          chatId: 1, pending: draft !== undefined, head: commits[0] ?? '', value: whichValue(file),
          revisions: commits.map((id, index) => ({ id, parents: commits.slice(index + 1, index + 2) })),
        })
      },
    },
    async close() {
      for (const socket of sockets) socket.destroy()
      server.closeAllConnections()
      server.close()
      await once(server, 'close')
    },
  }
}

const OWNER = 'journey-owner'
const newCommit = () => createHash('sha1').update(randomUUID()).digest('hex')

/** Opens the connection and then says nothing, which is all the recovery journey needs. */
function acceptWebSocket(request: IncomingMessage, socket: Duplex): void {
  const key = request.headers['sec-websocket-key'] ?? ''
  const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
}
