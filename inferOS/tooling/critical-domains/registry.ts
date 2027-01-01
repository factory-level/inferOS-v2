/**
 * Every domain and how it is checked. The contract, acceptance, regression and mutation commands read
 * only this. inventory.ts compares it with the file tree. See docs/critical-domains.md.
 *
 * Plain data, with the code behind `load`, because the mutation run reads it before it changes anything.
 * Paths are relative to inferOS/.
 */
import type { DomainSuite } from './suite.ts'

export interface SupportingDomain {
  domain: string
  classification: 'supporting'
  /** Why it does not need the suites of a critical domain. */
  reason: string
}

export interface Implementation {
  name: string
  /** The storage adapter it is built on. */
  adapter: string
}

/** The one implementation of a domain that stores nothing. */
export const PURE = 'domain'

export type Storage =
  | { kind: 'stores'; implementations: readonly [Implementation, ...Implementation[]] }
  /** Decides and keeps nothing. Its one implementation is called `domain`, and every suite still runs on it. */
  | { kind: 'pure'; reason: string }

export interface CriticalDomain {
  domain: string
  classification: 'critical'
  reason: string
  requirements: string
  storage: Storage
  /** Every test file that judges the mutants, unit tests included. If one is weakened, mutants survive. */
  propertyTests: readonly [string, ...string[]]
  /** Files of the domain, and of the libraries in libs/ that it imports. */
  mutate: readonly [string, ...string[]]
  /** Every other such file, with why it is left out. */
  notMutated: readonly { file: string; reason: string }[]
  /** More test files that must exist, such as a permission matrix. */
  additionalSuites: readonly { id: string; testFile: string; runs: 'pr' | 'merged' }[]
  load(): Promise<DomainSuite>
}

export type DomainEntry = CriticalDomain | SupportingDomain

const NO_LOGIC = 'only types and re-exports, so there is nothing to change'

export const REGISTRY: readonly DomainEntry[] = [
  {
    domain: 'agent-budget',
    classification: 'supporting',
    reason: 'It governs developer tooling and not product data.',
  },
  {
    domain: 'change-approval',
    classification: 'critical',
    reason: 'A wrong answer releases a change that nobody approved.',
    requirements: 'docs/requirements/change-approval.json',
    storage: { kind: 'pure', reason: 'It decides from the evidence it is given. The caller keeps the claims.' },
    propertyTests: ['tooling/critical-domains/change-approval/change-approval.property.test.ts'],
    mutate: ['domains/change-approval/index.ts'],
    notMutated: [],
    additionalSuites: [
      { id: 'run-once', testFile: 'domains/change-approval/change-approval.test.ts', runs: 'pr' },
    ],
    load: async () => (await import('./change-approval/suite.ts')).approval,
  },
  {
    domain: 'drafts',
    classification: 'critical',
    reason: 'A wrong save loses or exposes what a person wrote.',
    requirements: 'docs/requirements/save-draft.json',
    storage: {
      kind: 'stores',
      implementations: [
        { name: 'memory', adapter: 'infra/drafts/memory.ts' },
        { name: 'sqlite', adapter: 'infra/drafts/sqlite.ts' },
      ],
    },
    propertyTests: [
      'tooling/test-the-tests/drafts.property.test.ts', 'infra/drafts/guard.test.ts', 'libs/decision-trace/index.test.ts',
    ],
    mutate: [
      'domains/drafts/save.ts', 'domains/drafts/types.ts', 'domains/drafts/guard.ts', 'domains/drafts/adapter.ts',
      'libs/decision-trace/index.ts',
    ],
    notMutated: [{ file: 'domains/drafts/index.ts', reason: NO_LOGIC }],
    additionalSuites: [],
    load: async () => (await import('./drafts.ts')).drafts,
  },
  {
    domain: 'parcel-fixture',
    classification: 'critical',
    reason: 'The example that proves these checks are not written around drafts.',
    requirements: 'docs/requirements/parcel-fixture.json',
    storage: { kind: 'stores', implementations: [{ name: 'memory', adapter: 'infra/parcel-fixture/memory.ts' }] },
    propertyTests: ['tooling/critical-domains/parcel-fixture/parcels.property.test.ts'],
    mutate: ['domains/parcel-fixture/parcels.ts', 'domains/parcel-fixture/types.ts'],
    notMutated: [
      { file: 'domains/parcel-fixture/index.ts', reason: NO_LOGIC },
      { file: 'domains/parcel-fixture/adapter.ts', reason: NO_LOGIC },
    ],
    additionalSuites: [],
    load: async () => (await import('./parcel-fixture/suite.ts')).parcels,
  },
]

export const isCritical = (entry: DomainEntry): entry is CriticalDomain => entry.classification === 'critical'

export const implementationNames = ({ storage }: CriticalDomain): string[] =>
  storage.kind === 'pure' ? [PURE] : storage.implementations.map(({ name }) => name)

/** The registered critical domain called `name`. */
export function criticalDomain(name: string): CriticalDomain {
  const critical = REGISTRY.filter(isCritical)
  const found = critical.find(({ domain }) => domain === name)
  if (found === undefined) throw new Error(`choose a domain: ${critical.map(({ domain }) => domain).join(', ')}`)
  return found
}
