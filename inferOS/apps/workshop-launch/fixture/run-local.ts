// Stands in for scripts/run-local.ts in a disposable repository: it takes the same `--port`, and starts the
// server as a child the same way. `behaviour.txt` beside it says what goes wrong. Node built-ins only,
// because it is copied out of this package.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const here = import.meta.dirname
const behaviour = readFileSync(join(here, 'behaviour.txt'), 'utf8').trim()
const port = Number(process.argv[process.argv.indexOf('--port') + 1])

if (behaviour === 'build-fails') {
  // Another part of the build is still running when this one fails.
  spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  await sleep(300)
  console.error('fixture: build failed')
  process.exit(1)
}
if (!process.argv.includes('--serve')) {
  if (behaviour === 'changes-lockfile') writeFileSync(join(here, '../pnpm-lock.yaml'), 'rewritten\n')
  const child = spawn(process.execPath, [import.meta.filename, '--serve', '--port', String(port)], { stdio: 'inherit' })
  process.on('SIGTERM', () => child.kill('SIGTERM'))
  child.on('exit', (code) => process.exit(code ?? 1))
} else {
  serve()
}

function serve(): void {
  const title = behaviour === 'wrong-app' ? 'Something else' : 'Cloudflare OS'
  const settings = ['resolve', 1, { passwordAuthEnabled: true, authMode: 'token' }]
  if (behaviour === 'ignores-sigterm') process.on('SIGTERM', () => {})
  const server = createServer((request, response) => {
    if (request.url === '/environment') response.end(JSON.stringify(process.env))
    else if (request.url === '/api') response.end(`${JSON.stringify(settings)}\n`)
    else response.end(`<title>${title}</title>`)
  })
  server.on('upgrade', (request, socket) => {
    const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    // One short text frame, sent on the first message, is all the readiness check waits for.
    const text = Buffer.from(JSON.stringify(settings))
    socket.once('data', () => socket.write(Buffer.concat([Buffer.from([0x81, text.length]), text])))
    socket.on('error', () => {})
  })
  if (behaviour !== 'never-listens') server.listen(port, 'localhost')
  else setInterval(() => {}, 1_000)
}
