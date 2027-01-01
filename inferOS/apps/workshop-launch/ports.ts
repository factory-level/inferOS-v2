import { once } from 'node:events'
import { createServer } from 'node:net'

/** 8787 and 3000 are what upstream uses when told nothing, so a run never takes them. */
export const DEFAULT_SERVER_PORTS: readonly number[] = [8787, 3000]
/** Searched in order. */
export const PORT_RANGE = { first: 8800, last: 8999 } as const

/** Always `localhost`: it is the origin upstream's scripts print, build connect links from and compare. */
export const originOf = (port: number): string => `http://localhost:${port}`

/** Whether both loopback addresses are free. Only the server's own bind settles it, so readiness checks the owner. */
export async function isFree(port: number): Promise<boolean> {
  for (const host of ['127.0.0.1', '::1']) {
    const server = createServer()
    try {
      server.listen({ port, host, exclusive: true })
      await once(server, 'listening')
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : undefined
      // A machine without IPv6 has no ::1 to collide on.
      if (host === '::1' && (code === 'EADDRNOTAVAIL' || code === 'EAFNOSUPPORT')) continue
      if (code === 'EADDRINUSE' || code === 'EACCES') return false
      throw error
    } finally {
      if (server.listening) {
        server.close()
        await once(server, 'close')
      }
    }
  }
  return true
}
