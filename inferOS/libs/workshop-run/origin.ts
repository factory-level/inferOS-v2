/** A local origin, without credentials, query, fragment, path or alternate host spelling. */
export function loopbackOrigin(value: string, use: 'bridge' | 'journey'): boolean {
  if (!URL.canParse(value)) return false
  const { protocol, hostname, origin, port } = new URL(value)
  if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)) return false
  if (use === 'bridge') return value === origin && (protocol === 'http:' || protocol === 'https:')
  return protocol === 'http:' && port !== '' && (value === origin || value === origin + '/')
}
