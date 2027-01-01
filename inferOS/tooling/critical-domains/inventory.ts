/** Compares the registry with what is really in the file tree. */
import { existsSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { readRequirements } from '../acceptance/check.ts'
import { findReferences } from '../import-fences/references.ts'
import { listFiles } from '../shared/files.ts'
import { implementationNames, isCritical, type CriticalDomain, type DomainEntry } from './registry.ts'

const SOURCE = /\.[cm]?[jt]sx?$/
const TEST = /\.test\.[cm]?[jt]sx?$/

/**
 * What the registry leaves out or gets wrong, one line each. `root` is inferOS/. Throws when a suite has
 * nothing to run or cannot load, because then there is no verdict.
 */
export async function findGaps(root: string, registry: readonly DomainEntry[]): Promise<string[]> {
  const inDomains = listFiles(root, 'domains')
  const inInfra = listFiles(root, 'infra').filter((file) => SOURCE.test(file) && !TEST.test(file))
  const domains = [...new Set(inDomains.map((file) => file.split('/')).flatMap(([, domain = '', ...rest]) => (rest.length > 0 ? [domain] : [])))]
  if (domains.length === 0) throw new Error('no domain found in domains/')
  const names = registry.map(({ domain }) => domain)
  const critical = registry.filter(isCritical)

  const gaps = [
    ...inDomains.filter((file) => SOURCE.test(file) && file.split('/').length === 2)
      .map((file) => `${file}: put it in the folder of a domain`),
    ...domains.filter((domain) => !names.includes(domain))
      .map((domain) => `domains/${domain}/index.ts: this domain is not classified in tooling/critical-domains/registry.ts`),
    ...names.filter((name, index) => names.indexOf(name) !== index).map((name) => `domains/${name}/index.ts: registered twice`),
    ...registry.filter(({ reason }) => reason.trim() === '').map(({ domain }) => `domains/${domain}/index.ts: classified without a reason`),
    ...names.filter((name) => !inDomains.includes(`domains/${name}/index.ts`))
      .map((name) => `domains/${name}/index.ts: registered, but there is no such entry point`),
    ...listFiles(root, 'docs/requirements').filter((file) => !critical.some(({ requirements }) => requirements === file))
      .map((file) => `${file}: no critical domain is registered with these requirements`),
  ]
  for (const entry of critical) {
    gaps.push(...findFileGaps(root, entry, inDomains, inInfra), ...await findSuiteGaps(root, entry))
  }
  return gaps
}

function findFileGaps(root: string, entry: CriticalDomain, inDomains: string[], inInfra: string[]): string[] {
  const { domain, storage, mutate, notMutated, propertyTests, additionalSuites, requirements } = entry
  const own = inDomains.filter((file) => file.startsWith(`domains/${domain}/`) && SOURCE.test(file) && !TEST.test(file))
  const sources = [...own, ...findLibraryFiles(root, own)]
  const adapters = inInfra.filter((file) => importsAdapter(root, file, domain))
  const registered: string[] = storage.kind === 'pure' ? [] : storage.implementations.map(({ adapter }) => adapter)
  const targets: string[] = [...mutate, ...notMutated.map(({ file }) => file)]
  const tests = [...propertyTests, ...additionalSuites.map(({ testFile }) => testFile)]

  const gaps = [
    ...adapters.filter((file) => !registered.includes(file)).map((file) => `${file}: a store of ${domain} that is not registered`),
    ...registered.filter((file) => !adapters.includes(file))
      .map((file) => `${file}: registered as a store of ${domain}, but it is missing or does not use its adapter.ts`),
    ...sources.filter((file) => !targets.includes(file)).map((file) => `${file}: neither a mutation target nor left out with a reason`),
    ...targets.filter((file) => !sources.includes(file)).map((file) => `${file}: listed for mutation tests of ${domain}, but not in it or a library it imports`),
    ...notMutated.filter(({ reason }) => reason.trim() === '').map(({ file }) => `${file}: left out of mutation tests without a reason`),
    ...[requirements, ...tests].filter((file) => !existsSync(join(root, file))).map((file) => `${file}: registered for ${domain}, but missing`),
  ]
  if (storage.kind === 'pure') {
    if (storage.reason.trim() === '') gaps.push(`domains/${domain}/index.ts: registered as pure without a reason`)
    // Either one means that it does have storage, which then needs its implementations listed.
    gaps.push(...[...sources, ...inInfra]
      .filter((file) => file === `domains/${domain}/adapter.ts` || file.startsWith(`infra/${domain}/`))
      .map((file) => `${file}: ${domain} is registered as pure, so it may not have storage`))
  }
  return gaps
}

const importsAdapter = (root: string, file: string, domain: string): boolean =>
  findImports(root, file).some((path) => path.replace(SOURCE, '') === `domains/${domain}/adapter`)

/** The files that `file` imports by a relative path. */
function findImports(root: string, file: string): string[] {
  return findReferences(file, readFileSync(join(root, file), 'utf8')).flatMap(({ specifier }) =>
    (specifier?.startsWith('.') === true ? [posix.join(posix.dirname(file), specifier)] : []))
}

/** Every source file of the libraries that `files` import. Rules moved into one still need mutation tests. */
function findLibraryFiles(root: string, files: string[]): string[] {
  const folders = new Set(files.flatMap((file) => findImports(root, file))
    .filter((path) => path.startsWith('libs/')).map((path) => path.split('/').slice(0, 2).join('/')))
  return [...folders].flatMap((folder) => listFiles(root, folder)).filter((file) => SOURCE.test(file) && !TEST.test(file))
}

async function findSuiteGaps(root: string, entry: CriticalDomain): Promise<string[]> {
  const { domain, requirements } = entry
  // Already reported as missing.
  if (!existsSync(join(root, requirements))) return []
  const { implementations, knownBad, contractCases, acceptanceIds, regressions } = await entry.load()
  for (const [part, { length }] of Object.entries({ implementations, knownBad, contractCases, acceptanceIds, regressions })) {
    if (length === 0) throw new Error(`${domain} has no ${part}, so nothing was checked`)
  }
  const ids = readRequirements(join(root, requirements)).map(({ id }) => id)
  const expected = implementationNames(entry)
  const broken = knownBad.map(({ name }) => name)
  return [
    ...ids.filter((id) => !acceptanceIds.includes(id)).map((id) => `${requirements}: ${id} has no acceptance test`),
    ...acceptanceIds.filter((id) => !ids.includes(id)).map((id) => `${requirements}: ${id} has a test but is not listed`),
    ...expected.filter((name) => !implementations.includes(name)).map((name) => `domains/${domain}/index.ts: no suite runs on ${name}`),
    ...implementations.filter((name) => !expected.includes(name))
      .map((name) => `domains/${domain}/index.ts: the suites run on ${name}, which is not registered`),
    ...regressions.filter(({ foundOn }) => !broken.includes(foundOn))
      .map(({ foundOn }) => `domains/${domain}/index.ts: a regression names ${foundOn}, which is not a broken implementation`),
  ]
}
