import { once } from 'node:events'
import { z } from 'zod'

/** One Cap'n Web call, `getServerConfig()`. It needs no account, changes nothing and returns no secrets. */
const CALL = ['["push",["pipeline",0,["getServerConfig"],[]]]', '["pull",1]'] as const
const reply = z.tuple([z.literal('resolve'), z.literal(1), z.object({ passwordAuthEnabled: z.boolean(), authMode: z.string() })])
const PAGE_TITLE = '<title>Cloudflare OS</title>'

const isReply = (line: unknown): boolean => {
  if (typeof line !== 'string') return false
  try {
    return reply.safeParse(JSON.parse(line)).success
  } catch {
    return false
  }
}

async function problemWith(what: string, check: () => Promise<boolean>): Promise<string | undefined> {
  try {
    return await check() ? undefined : `${what} gave an unexpected answer`
  } catch {
    return `${what} did not answer`
  }
}

async function readOverWebSocket(origin: string, signal: AbortSignal): Promise<boolean> {
  const socket = new WebSocket(`${origin.replace('http:', 'ws:')}/api`)
  try {
    const failed = Promise.race([once(socket, 'error', { signal }), once(socket, 'close', { signal })]).then(() => { throw new Error('closed') })
    const answered = once(socket, 'message', { signal })
    // Whichever loses the race still settles, and nothing else is listening for it.
    answered.catch(() => {})
    await Promise.race([once(socket, 'open', { signal }), failed])
    for (const line of CALL) socket.send(line)
    const [event] = await Promise.race([answered, failed])
    return event instanceof MessageEvent && isReply(event.data)
  } finally {
    socket.close()
  }
}

/**
 * Opens the page, then reads the server's settings over HTTP and over the WebSocket a browser uses.
 * Returns the first problem, or undefined when all three work.
 */
export async function workshopProblem({ url, apiUrl }: { url: string; apiUrl: string }, timeoutMs = 5_000): Promise<string | undefined> {
  // Redirects are not followed, because one could lead to another instance.
  const options = () => ({ redirect: 'error', signal: AbortSignal.timeout(timeoutMs) } as const)
  return await problemWith('the page', async () => (await (await fetch(url, options())).text()).includes(PAGE_TITLE))
    ?? await problemWith('the API', async () =>
      (await (await fetch(`${apiUrl}/api`, { ...options(), method: 'POST', body: CALL.join('\n') })).text()).split('\n').some(isReply))
    ?? await problemWith('the API WebSocket', () => readOverWebSocket(apiUrl, AbortSignal.timeout(timeoutMs)))
}
