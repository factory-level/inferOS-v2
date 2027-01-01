import { request } from 'node:http'
import { text } from 'node:stream/consumers'
import { expect, it } from 'vitest'
import { startPickerDemo } from './server.ts'

// Not `fetch`: Codex's sandbox sends that to a proxy, even for this machine.
const get = (url: string, path: string, method = 'GET') => new Promise<{ status: number | undefined; policy: unknown; body: string }>((resolve, reject) => {
  request(new URL(url), { path, method }, (response) => {
    text(response).then((body) => resolve({ status: response.statusCode, policy: response.headers['content-security-policy'], body }), reject)
  }).on('error', reject).end()
})

it('serves only the demo files, on loopback, to a page that may connect to nothing', async () => {
  const { url, close } = await startPickerDemo()
  try {
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/)
    const page = await get(url, '/')
    expect(page.body).toContain('Every account, model and counter here is made up.')
    expect(page.policy).toContain("default-src 'none'")
    expect(page.policy).not.toContain('connect-src')
    for (const path of ['/demo.css', '/main.js', '/demo.js', '/picker.js']) expect((await get(url, path)).status).toBe(200)
    for (const path of ['/server.ts', '/../../package.json']) expect((await get(url, path)).status).toBe(404)
    expect((await get(url, '/', 'POST')).status).toBe(404)
  } finally {
    await close()
  }
})
