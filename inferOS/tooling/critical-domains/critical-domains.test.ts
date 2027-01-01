import { cpSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readRequirements } from '../acceptance/check.ts'
import { createTemporaryFolder, type TemporaryFolder } from '../shared/files.ts'
import { findGaps } from './inventory.ts'
import { implementationNames, isCritical, REGISTRY, type CriticalDomain, type DomainEntry } from './registry.ts'
import type { DomainSuite } from './suite.ts'

const INFEROS = join(import.meta.dirname, '../..')
const critical = REGISTRY.filter(isCritical)

// Written out, so that removing code together with its registration still shows up as a changed test.
it('registers these domains, with these requirements, implementations and mutation targets', () => {
  expect(REGISTRY.map(({ domain, classification }) => [domain, classification])).toEqual([
    ['agent-budget', 'supporting'], ['change-approval', 'critical'], ['drafts', 'critical'], ['parcel-fixture', 'critical'],
  ])
  expect(critical.map((entry) => ({
    domain: entry.domain,
    ids: readRequirements(join(INFEROS, entry.requirements)).map(({ id }) => id),
    implementations: implementationNames(entry),
    mutate: entry.mutate,
  }))).toEqual([
    {
      domain: 'change-approval',
      ids: ['APPROVAL-001', 'APPROVAL-002', 'APPROVAL-003', 'APPROVAL-004', 'APPROVAL-005', 'APPROVAL-006', 'APPROVAL-007'],
      implementations: ['domain'], mutate: ['domains/change-approval/index.ts'],
    },
    {
      domain: 'drafts', ids: ['DRAFT-001', 'DRAFT-002', 'DRAFT-003', 'DRAFT-004'],
      implementations: ['memory', 'sqlite'],
      mutate: [
        'domains/drafts/save.ts', 'domains/drafts/types.ts', 'domains/drafts/guard.ts', 'domains/drafts/adapter.ts',
        'libs/decision-trace/index.ts',
      ],
    },
    {
      domain: 'parcel-fixture', ids: ['PARCEL-001', 'PARCEL-002', 'PARCEL-003', 'PARCEL-004'],
      implementations: ['memory'], mutate: ['domains/parcel-fixture/parcels.ts', 'domains/parcel-fixture/types.ts'],
    },
  ])
})

describe.each(critical)('$domain', (entry) => {
  const requirements = readRequirements(join(INFEROS, entry.requirements))

  it.each(implementationNames(entry))('%s passes its contract, requirements and regressions', async (name) => {
    const suite = await entry.load()
    const results = [
      ...await suite.runContract(name), ...await suite.runAcceptance(name, requirements), ...await suite.replay(name),
    ]
    expect(results.filter(({ failure }) => failure !== undefined)).toEqual([])
    expect(results).toHaveLength(suite.contractCases.length + requirements.length + suite.regressions.length)
  })

  it('catches each broken implementation, and between them they violate every requirement', async () => {
    const suite = await entry.load()
    const violated = new Set<string>()
    for (const { name, caughtBy } of suite.knownBad) {
      const failed = (await suite.runContract(name)).filter(({ failure }) => failure !== undefined)
      expect(failed.map((result) => result.name), name).toEqual(expect.arrayContaining([...caughtBy]))
      expect(caughtBy.length, name).toBeGreaterThan(0)
      const broken = (await suite.runAcceptance(name, requirements)).filter(({ failure }) => failure !== undefined)
      expect(broken.length, `${name} violates no requirement`).toBeGreaterThan(0)
      for (const { id } of broken) violated.add(id)
    }
    expect([...violated].toSorted()).toEqual(requirements.map(({ id }) => id))
  })

  it('finds each regression again from its seed, on the implementation it names', async () => {
    const suite = await entry.load()
    for (const { foundOn, seed, steps } of suite.regressions) {
      expect((await suite.search(foundOn, seed))?.steps, foundOn).toEqual(steps)
    }
  }, 120_000)
})

it.each(['change-approval', 'parcel-fixture'])('takes only types from the %s code where answers are worked out', (domain) => {
  const folder = join(import.meta.dirname, domain)
  const imports = readdirSync(folder).filter((file) => file !== 'subjects.ts')
    .flatMap((file) => readFileSync(join(folder, file), 'utf8').split('\n'))
    .filter((line) => /\bfrom '[^']*\/(?:domains|infra)\//.test(line))
  expect(imports.length).toBeGreaterThan(0)
  expect(imports.filter((line) => !(line.startsWith('import type ') && line.endsWith(`/domains/${domain}/index.ts'`)))).toEqual([])
})

describe('findGaps', () => {
  let copy: TemporaryFolder
  beforeEach(() => {
    copy = createTemporaryFolder('critical-domains-')
    for (const folder of ['domains', 'infra', 'libs', 'docs/requirements', 'tooling/critical-domains', 'tooling/test-the-tests']) {
      cpSync(join(INFEROS, folder), join(copy.root, folder), { recursive: true })
    }
  })
  afterEach(() => copy.remove())

  const PARCELS = 'domains/parcel-fixture/index.ts'
  const parcels = (change: Partial<CriticalDomain>): DomainEntry[] =>
    REGISTRY.map((entry) => (isCritical(entry) && entry.domain === 'parcel-fixture' ? { ...entry, ...change } : entry))
  const parcelSuite = (change: (suite: DomainSuite) => Partial<DomainSuite>): DomainEntry[] => {
    const entry = critical.find(({ domain }) => domain === 'parcel-fixture')
    return parcels({
      async load() {
        if (entry === undefined) throw new Error('parcel-fixture is not registered')
        const suite = await entry.load()
        return { ...suite, ...change(suite) }
      },
    })
  }

  it('finds none in our own code', async () => {
    expect(await findGaps(INFEROS, REGISTRY)).toEqual([])
    expect(await findGaps(copy.root, REGISTRY)).toEqual([])
  })

  it.each<[gap: string, plant: () => void, expected: string]>([
    ['a new domain', () => copy.put('domains/places/index.ts', ''), 'domains/places/index.ts: this domain is not classified'],
    ['a domain without an entry point', () => copy.put('domains/places/rules.ts', ''), 'domains/places/index.ts: this domain is not classified'],
    ['a loose file', () => copy.put('domains/places.ts', ''), 'domains/places.ts: put it in the folder'],
    ['requirements nobody claims', () => copy.put('docs/requirements/places.json', '{}'), 'docs/requirements/places.json: no critical domain'],
    [
      'a second store', () => copy.put('infra/elsewhere/store.ts', "import type { ParcelStore } from '../../domains/parcel-fixture/adapter.ts'"),
      'infra/elsewhere/store.ts: a store of parcel-fixture that is not registered',
    ],
    ['a new source file', () => copy.put('domains/drafts/more.ts', ''), 'domains/drafts/more.ts: neither a mutation target'],
    [
      'a library that the domain starts to import',
      () => copy.put('domains/drafts/index.ts', "import '../../libs/client-sample/format-duration.ts'"),
      'libs/client-sample/format-duration.ts: neither a mutation target',
    ],
    ['a new file in an imported library', () => copy.put('libs/decision-trace/more.ts', ''), 'libs/decision-trace/more.ts: neither a mutation target'],
    ['a deleted implementation', () => rmSync(join(copy.root, 'infra/drafts/sqlite.ts')), 'infra/drafts/sqlite.ts: registered as a store of drafts'],
    ['a deleted mutation target', () => rmSync(join(copy.root, 'domains/drafts/save.ts')), 'domains/drafts/save.ts: listed for mutation'],
    [
      'a deleted property test', () => rmSync(join(copy.root, 'tooling/test-the-tests/drafts.property.test.ts')),
      'tooling/test-the-tests/drafts.property.test.ts: registered for drafts, but missing',
    ],
    ['deleted requirements', () => rmSync(join(copy.root, 'docs/requirements/save-draft.json')), 'docs/requirements/save-draft.json: registered for drafts, but missing'],
  ])('reports %s, and nothing once it is put right', async (_gap, plant, expected) => {
    plant()
    const gaps = await findGaps(copy.root, REGISTRY)
    expect(gaps).toHaveLength(1)
    expect(gaps[0]).toContain(expected)
    for (const folder of ['domains', 'infra', 'libs', 'docs/requirements', 'tooling/test-the-tests']) {
      rmSync(join(copy.root, folder), { recursive: true })
      cpSync(join(INFEROS, folder), join(copy.root, folder), { recursive: true })
    }
    expect(await findGaps(copy.root, REGISTRY)).toEqual([])
  })

  it.each<[gap: string, registry: DomainEntry[], expected: string]>([
    ['a removed entry', REGISTRY.filter(({ domain }) => domain !== 'agent-budget'), 'domains/agent-budget/index.ts: this domain is not classified'],
    ['a blank reason', REGISTRY.map((entry) => (isCritical(entry) ? entry : { ...entry, reason: ' ' })), 'domains/agent-budget/index.ts: classified without a reason'],
    ['a removed mutation target', parcels({ mutate: ['domains/parcel-fixture/parcels.ts'] }), 'domains/parcel-fixture/types.ts: neither a mutation target'],
    [
      'a mutation target in a library that the domain does not import',
      parcels({ mutate: ['domains/parcel-fixture/parcels.ts', 'domains/parcel-fixture/types.ts', 'libs/decision-trace/index.ts'] }),
      'libs/decision-trace/index.ts: listed for mutation tests of parcel-fixture, but not in it or a library it imports',
    ],
    ['a requirement without its test', parcelSuite(({ acceptanceIds }) => ({ acceptanceIds: acceptanceIds.slice(1) })), 'PARCEL-001 has no acceptance test'],
    ['a suite that leaves out a store', parcelSuite(() => ({ implementations: ['other'] })), `${PARCELS}: no suite runs on memory`],
    ['a regression on a fault that is gone', parcelSuite(({ knownBad }) => ({ knownBad: knownBad.slice(1) })), 'a regression names bad-skips-a-state'],
  ])('reports %s', async (_gap, registry, expected) => {
    expect((await findGaps(copy.root, registry)).join('\n')).toContain(expected)
  })

  it('does not accept `pure` as a way to register no store', async () => {
    const gaps = await findGaps(copy.root, parcels({ storage: { kind: 'pure', reason: 'it only decides' } }))
    expect(gaps).toEqual([
      'infra/parcel-fixture/memory.ts: a store of parcel-fixture that is not registered',
      'domains/parcel-fixture/adapter.ts: parcel-fixture is registered as pure, so it may not have storage',
      'infra/parcel-fixture/memory.ts: parcel-fixture is registered as pure, so it may not have storage',
      `${PARCELS}: no suite runs on domain`,
      `${PARCELS}: the suites run on memory, which is not registered`,
    ])
  })

  it('accepts a pure domain only with its suites run on the domain itself', async () => {
    copy.put('domains/rules/index.ts', '')
    const [example] = critical
    if (example === undefined) throw new Error('there is no critical domain')
    const pure = (names: string[]): CriticalDomain => ({
      ...example, domain: 'rules', storage: { kind: 'pure', reason: 'it only decides' }, mutate: ['domains/rules/index.ts'], notMutated: [],
      load: async () => ({ ...await example.load(), implementations: names }),
    })
    expect(await findGaps(copy.root, [...REGISTRY, pure(['domain'])])).toEqual([])
    await expect(findGaps(copy.root, [...REGISTRY, pure([])])).rejects.toThrow('rules has no implementations')
  })

  it.each(['implementations', 'knownBad', 'contractCases', 'acceptanceIds', 'regressions'] as const)(
    'reaches no verdict when a suite has no %s', async (part) => {
      await expect(findGaps(copy.root, parcelSuite(() => ({ [part]: [] })))).rejects.toThrow(`parcel-fixture has no ${part}`)
    })

  it('reaches no verdict when a suite cannot load, or there is no domain', async () => {
    const load = async (): Promise<DomainSuite> => { throw new Error('planted crash') }
    await expect(findGaps(copy.root, parcels({ load }))).rejects.toThrow('planted crash')
    rmSync(join(copy.root, 'domains'), { recursive: true })
    copy.put('domains/.gitkeep', '')
    await expect(findGaps(copy.root, REGISTRY)).rejects.toThrow('no domain found')
  })
})
