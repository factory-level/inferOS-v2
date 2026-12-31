import { parseArgs } from 'node:util'
import { criticalDomain, implementationNames, isCritical, REGISTRY, type CriticalDomain } from './registry.ts'
import type { DomainSuite } from './suite.ts'

export interface Target {
  entry: CriticalDomain
  suite: DomainSuite
  /** The implementations to run. */
  names: readonly string[]
}

/**
 * Reads `[--domain <domain>] [implementation]`. Without an implementation, all that must pass; without a
 * domain either, those of every critical domain. An implementation alone is one of drafts, as before
 * there was a second domain.
 */
export async function chooseTargets(args: string[]): Promise<Target[]> {
  const { values, positionals: [name, ...extra] } = parseArgs({
    args, allowPositionals: true, options: { domain: { type: 'string' } },
  })
  if (extra.length > 0) throw new Error('usage: [--domain <domain>] [implementation]')
  const domain = values.domain ?? (name === undefined ? undefined : 'drafts')
  const entries = domain === undefined ? REGISTRY.filter(isCritical) : [criticalDomain(domain)]
  if (entries.length === 0) throw new Error('there is no critical domain')
  return Promise.all(entries.map(async (entry) =>
    ({ entry, suite: await entry.load(), names: name === undefined ? implementationNames(entry) : [name] })))
}
