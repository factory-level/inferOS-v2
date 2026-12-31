// A read-only decision aid for a proposed use. It must work before a package install.
import { isObject, type JsonObject } from '../agent-policy/json.ts'

/** One protected, reviewed catalog for this repository. */
export const CATALOG = 'inferOS/tooling/curated-libraries/catalog.json'

const repoTargets = ['libs', 'domains', 'infra', 'apps', 'tests', 'tooling']
const clients = ['blueprint-client', 'gadget-client']
const servers = ['blueprint-server', 'gadget-server']
const slug = /^[a-z][a-z0-9-]*$/
const part = '[a-z0-9][a-z0-9._-]*'
const packageName = new RegExp(`^(?:@${part}/)?${part}$`)
const exactVersion = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/

/** Malformed request or catalog content, distinct from unavailable evidence. */
export class InvalidRecord extends Error {}

function requireFields(value: unknown, keys: string[]): JsonObject {
  if (!isObject(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) {
    throw new InvalidRecord(`expected exactly these fields: ${keys.join(', ')}`)
  }
  return value
}

function field(record: JsonObject, key: string, pattern?: RegExp): string {
  const value = record[key]
  if (typeof value !== 'string' || !value || value.trim() !== value || (pattern && !pattern.test(value))) {
    throw new InvalidRecord(`invalid ${key}`)
  }
  return value
}

function list(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new InvalidRecord(`expected a list for ${label}`)
  return value
}

function parseCapabilities(value: unknown): string[] {
  const items = list(value, 'capabilities').map(item => {
    if (typeof item !== 'string' || !slug.test(item)) throw new InvalidRecord('invalid capability')
    return item
  })
  if (new Set(items).size !== items.length) throw new InvalidRecord('duplicate capability')
  return items.toSorted()
}

/** A target is one execution environment. A packaged artifact also needs its own digest. */
export function parseUse(input: unknown) {
  const data = requireFields(input, [
    'name', 'version', 'registry', 'integrity', 'license', 'entry', 'target', 'runtime',
    'purpose', 'capabilities', 'bundleSha256',
  ])
  const target = field(data, 'target')
  const runtime = field(data, 'runtime', /^(node|worker|browser)$/)
  const bundled = clients.includes(target) || servers.includes(target)
  if (!bundled && !repoTargets.includes(target)) throw new InvalidRecord('invalid target')
  if (clients.includes(target) && runtime !== 'browser') throw new InvalidRecord('client requires browser')
  if (servers.includes(target) && runtime !== 'worker') throw new InvalidRecord('server requires worker')
  if (data.registry !== 'https://registry.npmjs.org/') throw new InvalidRecord('unsupported registry')
  if (!bundled && data.bundleSha256 !== null) throw new InvalidRecord('unexpected bundleSha256')
  const integrity = field(data, 'integrity', /^sha512-[A-Za-z0-9+/]{85}[AQgw]==$/)
  return {
    name: field(data, 'name', packageName),
    version: field(data, 'version', exactVersion),
    registry: data.registry, integrity, license: field(data, 'license'),
    entry: field(data, 'entry', /^\.(?:\/[A-Za-z0-9_@-][A-Za-z0-9_.@-]*)*$/),
    target, runtime, purpose: field(data, 'purpose', slug),
    capabilities: parseCapabilities(data.capabilities),
    bundleSha256: bundled ? field(data, 'bundleSha256', /^[a-f0-9]{64}$/) : null,
  }
}

type Use = ReturnType<typeof parseUse>

function parseEntry(input: unknown) {
  const data = requireFields(input, ['use', 'status', 'owner', 'reviewBy', 'reviewPR', 'guidance'])
  const date = field(data, 'reviewBy', /^\d{4}-\d{2}-\d{2}$/)
  const expires = Date.parse(date)
  if (!Number.isFinite(expires) || !new Date(expires).toISOString().startsWith(date)) {
    throw new InvalidRecord('invalid reviewBy date')
  }
  const reviewPR = data.reviewPR
  if (typeof reviewPR !== 'number' || !Number.isSafeInteger(reviewPR) || reviewPR < 1) {
    throw new InvalidRecord('expected a positive reviewPR number')
  }
  return {
    use: parseUse(data.use), status: field(data, 'status', /^(active|deprecated|revoked)$/),
    owner: field(data, 'owner'), expires, reviewPR, guidance: field(data, 'guidance'),
  }
}

/** Reject ambiguous entries. A revocation covers that package version in every target. */
export function parseCatalog(input: unknown) {
  const data = requireFields(input, ['schemaVersion', 'entries'])
  if (data.schemaVersion !== 1) throw new InvalidRecord('unsupported schemaVersion')
  const entries = list(data.entries, 'entries').map(parseEntry)
  const seen = new Set<string>()
  const releases = new Map<string, string>()
  for (const { use } of entries) {
    const key = JSON.stringify(use)
    if (seen.has(key)) throw new InvalidRecord('duplicate library scope')
    seen.add(key)
    const id = `${use.name}@${use.version}`
    const identity = JSON.stringify([use.integrity, use.license])
    if (releases.has(id) && releases.get(id) !== identity) throw new InvalidRecord('conflicting release metadata')
    releases.set(id, identity)
  }
  return entries
}

/** A match only covers selection. Installation, import fences and runtime authority remain separate. */
export function decide(entries: ReturnType<typeof parseCatalog>, use: Use, now: number) {
  if (!Number.isFinite(now)) throw new InvalidRecord('invalid clock')
  const release = entries.filter(row => row.use.name === use.name && row.use.version === use.version)
  if (release.some(row => row.status === 'revoked')) return { result: 'blocked', reason: 'revoked' }
  if (release.some(row => row.use.integrity !== use.integrity)) return { result: 'blocked', reason: 'integrity' }
  const match = release.find(row => JSON.stringify(row.use) === JSON.stringify(use))
  if (!match) return { result: 'review', reason: release.length ? 'scope-changed' : 'new-release' }
  const reviewPR = match.reviewPR
  if (match.status !== 'active') return { result: 'blocked', reason: 'deprecated', reviewPR }
  if (now >= match.expires) return { result: 'review', reason: 'expired', reviewPR }
  return { result: 'match', reviewPR, guidance: match.guidance }
}
