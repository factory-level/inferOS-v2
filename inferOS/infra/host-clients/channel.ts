import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { ClientName } from './catalog.ts'

export interface Channel {
  write(value: unknown): void
  read(): Promise<unknown>
  close(): void
}

/** Consume client notices in order until the protocol recognizes a complete response. */
export async function readUntil<T>(io: Channel, consume: (message: unknown) => T | undefined): Promise<T> {
  for (let count = 0; count < 10_000; count++) {
    const result = consume(await io.read())
    if (result !== undefined) return result
  }
  throw new ClientStopped('unexpected reply')
}

export class ClientStopped extends Error {
  constructor(reason: 'timeout' | 'client stopped' | 'selection unavailable' | 'client mismatch' | 'unavailable' |
    'unexpected reply' | 'sign in on the host' | 'host tools enabled' | 'check plan limits' | 'unsupported request') {
    super(reason)
    this.name = 'ClientStopped'
  }
}

/** Forward the host login location and executable path. Never forward a provider key, proxy or alternate endpoint. */
export function childEnvironment(folder: string, source: NodeJS.ProcessEnv) {
  return { HOME: source['HOME'], PATH: source['PATH'], LANG: source['LANG'], USER: source['USER'], TMPDIR: folder, NO_COLOR: '1' }
}

/** Whether a program could not be started because it is not installed. */
export const isMissing = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ENOENT'

/** Only the local adapters open a child. Arguments are built on the host, with no shell or shared log. */
export function openClient(client: ClientName, args: string[], signal: AbortSignal): Channel {
  if (signal.aborted) throw new ClientStopped('client stopped')
  const folder = mkdtempSync(join(tmpdir(), 'workshop-turn-'))
  const child = spawn(client, args, {
    env: childEnvironment(folder, process.env), cwd: folder, shell: false, stdio: ['pipe', 'pipe', 'ignore'],
  })
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  const reader = lines[Symbol.asyncIterator]()
  let closed = false
  let bytes = 0
  let missing = false
  function stop() {
    if (closed) return
    closed = true
    lines.close()
    child.stdin.end()
    child.kill('SIGTERM')
    const force = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL') }, 2_000)
    force.unref()
  }
  child.on('error', (error) => {
    missing = isMissing(error)
    stop()
  })
  child.stdin.on('error', stop)
  child.stdout.on('error', stop)
  child.once('close', () => {
    closed = true
    signal.removeEventListener('abort', stop)
    rmSync(folder, { recursive: true, force: true, maxRetries: 2 })
  })
  signal.addEventListener('abort', stop, { once: true })
  return {
    close: stop,
    write(value) {
      if (closed || signal.aborted) throw new ClientStopped('client stopped')
      child.stdin.write(JSON.stringify(value) + '\n')
    },
    async read() {
      const line = await reader.next()
      if (signal.aborted) throw new ClientStopped('timeout')
      if (line.done) throw new ClientStopped(missing ? 'unavailable' : 'client stopped')
      bytes += Buffer.byteLength(line.value)
      if (bytes > 16 * 1024 * 1024) {
        stop()
        throw new ClientStopped('unexpected reply')
      }
      const parsed: unknown = JSON.parse(line.value)
      return parsed
    },
  }
}

export async function during<T>(channel: Channel, use: (channel: Channel) => Promise<T>): Promise<T> {
  try { return await use(channel) }
  finally { channel.close() }
}
