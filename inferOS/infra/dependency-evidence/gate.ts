/**
 * Decides whether the evidence for one build is complete and agrees. Everything in `Candidate` may be
 * wrong or forged. Everything in `Trusted` has to come from outside the candidate's own branch.
 */
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { compareDependencies, describeChanges, missingFacts, type Change, type Side, type VendoredCode } from '../../libs/dependency-evidence/delta.ts'
import { productionGraph } from '../../libs/dependency-evidence/lockfile.ts'
import { reconcileSbom, type Finding } from '../../libs/dependency-evidence/sbom.ts'
import type { CatalogAnswer } from './catalog.ts'
import { readJson, verifyProvenance, type Builder } from './provenance.ts'
import type { Revision } from './repository.ts'

/** The same catalog request in another workspace or dependency group is a different use. */
export interface LibraryUse {
  workspace: string
  development: boolean
  request: unknown
}

export interface Candidate {
  operationId: string
  name: string
  /** The workspace folder that the artifact was built from. */
  workspace: string
  base: string
  revision: string
  artifact: Uint8Array
  /** The text of the candidate's `pnpm-lock.yaml`. */
  lockfile: string
  /** A request for each curated library, as `inferOS/docs/curated-libraries.md` describes. */
  uses: readonly LibraryUse[]
  /** The text of a CycloneDX file. */
  sbom?: string
  provenance?: unknown
  /** What the existing `dependencies` check found: new advisories, and those upstream already had. */
  advisories?: { added: readonly string[]; inherited: readonly string[] }
  decision?: unknown
}

export interface Trusted {
  /** The reviewed main revision, whose catalog counts. */
  baseline: Revision
  /** The independently observed checkout and distribution, including where each selection is used. */
  build: Revision & Pick<Candidate, 'name' | 'workspace' | 'uses'>
  builder: Builder
  /** People who may decide. Never the identity of an agent. */
  maintainers: readonly string[]
  revokedDecisions: readonly string[]
  exclusions: readonly { id: string; reason: string }[]
  lookUp: (use: unknown) => CatalogAnswer
  now: Date
}

const decisionSchema = z.strictObject({
  id: z.string().min(1),
  operationId: z.string().min(1),
  verdict: z.enum(['approve-once', 'request-changes', 'reject']),
  reviewer: z.string().min(1),
  decidedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  base: z.string(),
  head: z.string(),
  artifactSha256: z.string(),
  changesSha256: z.string(),
  scopeSha256: z.string(),
  reason: z.string().min(1),
})

/** What a person decided, and exactly what about. */
export type Decision = z.infer<typeof decisionSchema>

/** The decision record, if there is one that can be read. */
export function readDecision(input: unknown): Decision | undefined {
  return decisionSchema.safeParse(input).data
}

const useSchema = z.object({
  name: z.string(), version: z.string(), integrity: z.string(), license: z.string(), target: z.string(), bundleSha256: z.string().nullable(),
})
type Use = z.infer<typeof useSchema>

/** Evidence that is missing. It stops the build as well, but says nothing against it. */
const MISSING = new Set([
  'sbom-absent', 'provenance-absent', 'advisories-absent', 'metadata-unknown', 'base-stale', 'catalog-unavailable', 'catalog-stale',
])

/** The step to repeat after a fix. The earliest one counts, because it changes what the later ones see. */
const STEPS = [
  ['base', /^(?:base|catalog)-/],
  ['dependencies', /^(?:lockfile|source|advisory|advisories|metadata)-/],
  ['library-review', /^library-/],
  ['build', /^(?:sbom|provenance)-/],
  ['decision', /^decision-/],
] as const

export interface Check {
  result: 'allowed' | 'blocked' | 'unavailable'
  findings: Finding[]
  changes: Change[]
  /** Known advisories that this change did not add. */
  inherited: readonly string[]
  catalogRevision: string
  artifactSha256: string
  changesSha256: string
  scopeSha256: string
  resumeAt: (typeof STEPS)[number][0] | 'promote'
}

export const sha256 = (content: string | Uint8Array): string => createHash('sha256').update(content).digest('hex')

/** Names a set of changes, so that a decision about one set cannot cover another. */
export const digestOfChanges = (changes: readonly Change[]): string => sha256(describeChanges(changes))

/** A decision covers the named artifact, workspace and exact reviewed uses, even with identical bytes. */
export const digestOfScope = ({ name, workspace, uses }: Pick<Candidate, 'name' | 'workspace' | 'uses'>): string =>
  sha256(JSON.stringify([name, workspace, uses]))

/** Checks all the evidence and reports everything that is wrong, not only the first thing. */
export function checkCandidate(candidate: Candidate, trusted: Trusted): Check {
  const { revision, sbom, provenance, advisories } = candidate
  const { baseline, build } = trusted
  const before = baseline.side
  const after = build.side
  const changes = compareDependencies(before, after)
  const graph = productionGraph(after.lock, build.workspace)
  const packages = checkPackages(before, after)
  const complete = !packages.some(({ rule }) => rule === 'metadata-unknown')
  const artifactSha256 = sha256(candidate.artifact)
  const lockfileSha256 = sha256(build.lockfile)
  const changesSha256 = digestOfChanges(changes)
  const scopeSha256 = digestOfScope(build)

  const findings = [
    ...candidate.base === baseline.revision ? [] : [finding('base-stale', candidate.base, 'this is not the current reviewed base')],
    ...revision === build.revision ? [] : [finding('source-revision', revision, 'a different commit was inspected')],
    ...candidate.lockfile === build.lockfile ? [] : [finding('lockfile-mismatch', 'pnpm-lock.yaml', 'the changes were read from another lockfile')],
    ...candidate.workspace === build.workspace && candidate.name === build.name && isDeepStrictEqual(candidate.uses, build.uses)
      ? [] : [finding('library-scope', build.workspace, 'the requested uses and workspace differ from the observed build')],
    ...packages,
    ...advisories === undefined
      ? [finding('advisories-absent', 'advisories', 'the advisory check has no result')]
      : advisories.added.map((line) => finding('advisory-new', line, 'this change adds it; update the package or have a person accept it')),
    ...checkLibraries(trusted, graph, changes),
    ...sbom === undefined
      ? [finding('sbom-absent', 'sbom', 'the build has no bill of materials')]
      : reconcileSbom(readJson(sbom), {
          name: build.name, artifactSha256, revision: build.revision, lockfileSha256, tree: graph.tree,
          facts: after.facts, vendored: after.vendored, exclusions: trusted.exclusions,
        }),
    ...provenance === undefined
      ? [finding('provenance-absent', 'provenance', 'the build has no provenance')]
      : verifyProvenance(provenance, { artifactSha256, revision: build.revision, lockfileSha256, sbomSha256: sbom === undefined ? undefined : sha256(sbom) }, trusted.builder),
    // A partial delta cannot contradict the complete one the reviewer saw. Missing facts already stop promotion.
    ...changes.length === 0 ? [] : checkDecision(candidate, trusted, { artifactSha256, scopeSha256, ...(complete && { changesSha256 }) }),
  ]
  return {
    result: findings.some(({ rule }) => !MISSING.has(rule)) ? 'blocked' : findings.length > 0 ? 'unavailable' : 'allowed',
    findings, changes, artifactSha256, changesSha256, scopeSha256,
    inherited: advisories?.inherited ?? [],
    catalogRevision: baseline.revision,
    resumeAt: STEPS.find(([, pattern]) => findings.some(({ rule }) => pattern.test(rule)))?.[0] ?? 'promote',
  }
}

const finding = (rule: string, subject: string, message: string): Finding => ({ rule, subject, message })

function checkPackages(before: Side, after: Side): Finding[] {
  return [
    ...[...after.lock.packages].filter(([, { source }]) => source !== 'registry')
      .map(([id]) => finding('source-foreign', id, 'it does not come from the public npm registry')),
    ...Object.entries({ before, after }).flatMap(([where, side]) => missingFacts(side)
      .map((id) => finding('metadata-unknown', id, `the ${where} license or install script could not be read`))),
  ]
}

function checkDecision(
  { decision: input, operationId, base, revision }: Candidate, trusted: Trusted,
  now: Pick<Check, 'artifactSha256' | 'scopeSha256'> & { changesSha256?: string },
): Finding[] {
  if (input === undefined) return [finding('decision-required', operationId, 'a person has to review these dependency changes')]
  const decision = readDecision(input)
  if (decision === undefined) return [finding('decision-invalid', operationId, 'the decision record is not complete or has unknown fields')]
  const covers = { operationId, base, head: revision, ...now }
  const same = Object.entries(covers).every(([name, value]) => Object.entries(decision).some(([key, decided]) => key === name && decided === value))
  const time = trusted.now.getTime()
  return [
    ...same ? [] : [finding('decision-scope', decision.id, 'it was made about another operation, revision, artifact or set of changes')],
    ...trusted.maintainers.includes(decision.reviewer) ? [] : [finding('decision-reviewer', decision.id, 'whoever made it may not decide this')],
    ...decision.verdict === 'approve-once' ? [] : [finding('decision-refused', decision.id, 'the reviewer did not approve')],
    ...trusted.revokedDecisions.includes(decision.id) ? [finding('decision-revoked', decision.id, 'it was revoked')] : [],
    ...Date.parse(decision.decidedAt) <= time && time < Date.parse(decision.expiresAt) ? [] : [finding('decision-expired', decision.id, 'it is not valid at this time')],
  ]
}

function checkLibraries(trusted: Trusted, graph: ReturnType<typeof productionGraph>, changes: readonly Change[]): Finding[] {
  const { build } = trusted
  const uses = build.uses.flatMap(({ workspace, development, request }) => {
    const parsed = useSchema.safeParse(request)
    return parsed.success ? [{ workspace, development, use: parsed.data }] : []
  })
  const undeclared = [
    ...changes.flatMap(({ selection }) => selection ? [selection] : [])
      .filter((added) => !uses.some(({ workspace, development, use }) =>
        workspace === added.workspace && development === added.development && use.bundleSha256 === null && idOf(use) === added.id))
      .map(({ workspace, development, id }) => `${workspace} (${development ? 'development' : 'production'}): ${id}`),
    ...build.side.vendored.filter((code) => !uses.some(({ use }) => covers(use, code)))
      .map(({ path }) => path),
  ]
  return [
    ...undeclared.map((subject) => finding('library-undeclared', subject, 'there is no library request for this use')),
    ...build.uses.flatMap((input) => checkUse(input, trusted, graph)),
  ]
}

const idOf = ({ name, version }: { name: string; version: string }): string => `${name}@${version}`

const covers = (use: Use, code: VendoredCode): boolean =>
  idOf(use) === idOf(code) && use.target === code.target && use.bundleSha256 === code.sha256

function checkUse({ workspace, development, request }: LibraryUse, trusted: Trusted, graph: ReturnType<typeof productionGraph>): Finding[] {
  const parsed = useSchema.safeParse(request)
  if (!parsed.success) return [finding('library-invalid', 'request', 'the library request cannot be read')]
  const use = parsed.data
  const subject = `${idOf(use)} in ${use.target}`
  const { result, reason = 'no reason given', base } = trusted.lookUp(request)
  switch (result) {
    case 'invalid': return [finding('library-invalid', subject, reason)]
    case 'unavailable': return [finding('catalog-unavailable', subject, 'the catalog gave no answer')]
    case 'blocked': return [finding('library-blocked', subject, reason)]
    case 'review': return [finding('library-review', subject, reason)]
    case 'match': {
      if (base !== trusted.baseline.revision) return [finding('catalog-stale', subject, 'the answer comes from another revision of the catalog')]
      const { lock, facts, vendored } = trusted.build.side
      const id = idOf(use)
      if (use.bundleSha256 !== null) {
        const code = vendored.find((entry) => covers(use, entry))
        if (!code || workspace !== trusted.build.workspace || development) {
          return [finding('library-integrity', subject, 'the shipped bundle does not match this target')]
        }
        return code.license === use.license ? [] : [finding('library-license', subject, 'the bundled license differs')]
      }
      const direct = lock.importers.get(workspace)?.some((dep) =>
        dep.development === development && dep.target.kind === 'package' && dep.target.id === id)
      if (!direct || !graph.workspaces.has(workspace) || (!development && !graph.tree.has(id))) {
        return [finding('library-scope', subject, 'this is not a direct use in the declared workspace and dependency group')]
      }
      if (lock.packages.get(id)?.integrity !== use.integrity) return [finding('library-integrity', subject, 'the resolved package has different bytes')]
      const metadata = facts.get(id)
      return !metadata || metadata.license === use.license ? [] : [finding('library-license', subject, 'the installed license differs')]
    }
  }
}
