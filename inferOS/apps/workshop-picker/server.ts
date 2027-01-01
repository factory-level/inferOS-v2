import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { demoScript, pickerScript } from './bundle.ts'

const MAIN = `import { mount } from '/picker.js'
import { startDemo } from '/demo.js'
startDemo(document, mount, { origin: location.origin, storage: localStorage })
`

/** Serves the demo page on this machine only. The page may load its own files and connect to nothing. */
export async function startPickerDemo(port = 0): Promise<{ url: string; close(): Promise<void> }> {
  const file = (name: string) => readFileSync(join(import.meta.dirname, name), 'utf8')
  const files = new Map([
    ['/', ['text/html', file('index.html')]],
    ['/demo.css', ['text/css', file('demo.css')]],
    ['/main.js', ['text/javascript', MAIN]],
    ['/demo.js', ['text/javascript', demoScript()]],
    ['/picker.js', ['text/javascript', `export const { mount } = ${pickerScript()}\n`]],
  ])
  const server = createServer((request, response) => {
    const [type, body] = files.get(request.url ?? '') ?? []
    if (request.method !== 'GET' || type === undefined) {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, {
      'content-type': `${type}; charset=utf-8`,
      'cache-control': 'no-store',
      // An idle connection would hold up closing the server.
      connection: 'close',
      'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    }).end(body)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject).listen(port, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('the server has no port')
  return {
    url: `http://127.0.0.1:${address.port}/`,
    close: () => server[Symbol.asyncDispose](),
  }
}
