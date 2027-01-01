// A made-up build of draft D-17 for the tests and the demo. Nothing here is a real key, person or package.
import { execFileSync } from 'node:child_process'
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { compareDependencies, type Side, type VendoredCode } from '../../libs/dependency-evidence/delta.ts'
import { AFTER, BEFORE, FACTS, GEO, integrity } from '../../libs/dependency-evidence/fixtures.ts'
import { parseLockfile, productionTree } from '../../libs/dependency-evidence/lockfile.ts'
import { createSbom } from '../../libs/dependency-evidence/sbom.ts'
import { lookUpInCatalog, type CatalogAnswer } from './catalog.ts'
import { digestOfChanges, digestOfScope, sha256, type Candidate, type Decision, type LibraryUse, type Trusted } from './gate.ts'
import { signedBytes } from './provenance.ts'

export const BUILDER = 'https://builder.example.invalid/trusted'

/** Made for this run only and never written down. It stands in for the builder's key. */
export const builderKeys = generateKeyPairSync('ed25519')

/** The distance helper used by repository code, as the catalog describes uses. */
export const GEO_USE = {
  name: '@example/geo-distance', version: '1.0.0', registry: 'https://registry.npmjs.org/', integrity: integrity('G'),
  license: 'MIT', entry: '.', target: 'infra', runtime: 'worker', purpose: 'distance-between-points',
  capabilities: [], bundleSha256: null,
}

/** The same helper, copied into the browser half of a gadget. */
export const bundledUse = (code: VendoredCode) =>
  ({ ...GEO_USE, target: code.target, runtime: code.target.endsWith('client') ? 'browser' : 'worker', bundleSha256: code.sha256 })

export const entryFor = (use: object, change: object = {}) =>
  ({ use, status: 'active', owner: 'example-team', reviewBy: '2099-01-01', reviewPR: 26, guidance: 'Offline distance only.', ...change })

export const site = (request: unknown, workspace = 'app', development = false): LibraryUse => ({ workspace, development, request })

export interface CatalogRepository {
  root: string
  /** Puts a catalog on the made-up `origin/main` and returns that commit. */
  merge(...entries: object[]): string
  mergeWithInventory(inventory: string, ...entries: object[]): string
  baseline(revision: string): string
  /** The real command's answer. It is asked once per request and catalog, because each start takes a while. */
  lookUp(use: unknown): CatalogAnswer
  remove(): void
}

/** A throwaway repository, so that the real catalog command has a trusted branch to read. */
export function createCatalogRepository(): CatalogRepository {
  const root = mkdtempSync(join(tmpdir(), 'dependency-evidence-'))
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
  const run = (commands: string[][]) => commands.map((args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', env })).at(-1) ?? ''
  const author = ['-c', 'user.name=Example', '-c', 'user.email=example@example.invalid', '-c', 'commit.gpgsign=false']
  run([['init', '-q']])
  const answers = new Map<string, CatalogAnswer>()
  const baselines = new Map<string, string>()
  return {
    root,
    merge(...entries) {
      return this.mergeWithInventory(BEFORE, ...entries)
    },
    mergeWithInventory(inventory, ...entries) {
      answers.clear()
      const file = join(root, 'inferOS/tooling/curated-libraries/catalog.json')
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, JSON.stringify({ schemaVersion: 1, entries }))
      // The catalog and its baseline are one revision in this disposable repository.
      writeFileSync(join(root, 'synthetic-inventory.txt'), inventory)
      const revision = run([
        ['add', '.'], [...author, 'commit', '-q', '--allow-empty', '-m', 'Catalog'],
        ['update-ref', 'refs/remotes/origin/main', 'HEAD'], ['rev-parse', 'HEAD'],
      ]).trim()
      baselines.set(revision, inventory)
      return revision
    },
    baseline(revision) {
      const inventory = baselines.get(revision)
      if (inventory === undefined) throw new Error('no baseline for the requested revision')
      return inventory
    },
    lookUp(use) {
      const key = JSON.stringify(use)
      const answer = answers.get(key) ?? lookUpInCatalog(root, use)
      answers.set(key, answer)
      return answer
    },
    remove: () => rmSync(root, { recursive: true, force: true }),
  }
}

const sideOf = (lockfile: string, vendored: readonly VendoredCode[] = []): Side =>
  ({ lock: parseLockfile(lockfile), builds: new Map(), facts: FACTS, vendored })

/** What the made-up builder signs about a build. */
export function signProvenance(
  about: { artifactSha256: string; revision: string; lockfileSha256: string; sbomSha256: string },
  { builder = BUILDER, key = builderKeys.privateKey, alsoFor = [] }: { builder?: string; key?: KeyObject; alsoFor?: string[] } = {},
) {
  const payload = Buffer.from(JSON.stringify({
    _type: 'https://in-toto.io/Statement/v1',
    subject: [about.artifactSha256, ...alsoFor].map((digest) => ({ name: 'draft-D-17', digest: { sha256: digest } })),
    predicateType: 'https://slsa.dev/provenance/v1',
    predicate: {
      buildDefinition: {
        buildType: 'https://builder.example.invalid/synthetic/v1',
        externalParameters: {},
        resolvedDependencies: [
          { uri: 'git+https://example.invalid/inferos', digest: { gitCommit: about.revision } },
          { uri: 'file:pnpm-lock.yaml', digest: { sha256: about.lockfileSha256 } },
        ],
      },
      runDetails: { builder: { id: builder }, byproducts: [{ name: 'sbom', digest: { sha256: about.sbomSha256 } }] },
    },
  }))
  const payloadType = 'application/vnd.in-toto+json'
  return {
    payloadType,
    payload: payload.toString('base64'),
    signatures: [{ sig: sign(null, signedBytes(payloadType, payload), key).toString('base64') }],
  }
}

export interface ScenarioOptions {
  /** The candidate's lockfile. Only the separate catalog repository names the baseline. */
  lockfile?: string
  vendored?: readonly VendoredCode[]
  uses?: readonly LibraryUse[]
  content?: string
  /** Changes the decision that the maintainer recorded. */
  decision?: Partial<Decision>
}

/** A complete candidate in which every piece agrees, and what the gate trusts. */
export function createScenario(repository: CatalogRepository, base: string, options: ScenarioOptions = {}): { candidate: Candidate & { decision: Decision }; trusted: Trusted } {
  const { lockfile = AFTER, vendored = [], uses = lockfile === AFTER ? [site(GEO_USE)] : [], content = 'draft D-17\n' } = options
  const original = repository.baseline(base)
  const before = sideOf(original)
  const after = sideOf(lockfile, vendored)
  const artifact = Buffer.from(content)
  const scope = { name: 'draft-D-17', workspace: 'app', uses }
  // A deterministic, synthetic source ID. This is not a commit in the working repository.
  const revision = sha256(JSON.stringify([scope, lockfile, vendored, content])).slice(0, 40)
  const about = { artifactSha256: sha256(artifact), revision, lockfileSha256: sha256(lockfile) }
  const sbom = JSON.stringify(createSbom({
    ...about, name: 'draft-D-17', tree: productionTree(after.lock, 'app'), facts: FACTS, vendored, exclusions: [],
  }))
  return {
    candidate: {
      operationId: 'op-42', ...structuredClone(scope), base, revision, artifact, lockfile,
      sbom, provenance: signProvenance({ ...about, sbomSha256: sha256(sbom) }),
      advisories: { added: [], inherited: [`${GEO.replace('geo-distance', 'text')} has an advisory that upstream had before`] },
      decision: {
        id: 'decision-1', operationId: 'op-42', verdict: 'approve-once', reviewer: 'example-maintainer',
        decidedAt: '2030-01-01T00:00:00Z', expiresAt: '2030-01-08T00:00:00Z', base, head: revision, scopeSha256: digestOfScope(scope),
        artifactSha256: about.artifactSha256, changesSha256: digestOfChanges(compareDependencies(before, after)),
        reason: 'Replaces a handwritten distance formula.', ...options.decision,
      },
    },
    trusted: {
      baseline: { revision: base, lockfile: original, side: before },
      build: { revision, lockfile, side: after, ...scope },
      builder: { id: BUILDER, publicKey: builderKeys.publicKey }, maintainers: ['example-maintainer'], revokedDecisions: [],
      exclusions: [], lookUp: repository.lookUp, now: new Date('2030-01-02T00:00:00Z'),
    },
  }
}
