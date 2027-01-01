/** Compares what two revisions resolve to. It reports facts. Whether they are acceptable is decided elsewhere. */
import type { Lockfile, ResolvedPackage } from './lockfile.ts'

/** What an installed package says about itself. The lockfile holds neither. */
export interface PackageFacts {
  license: string
  installScript: boolean
  /** Fingerprint the lifecycle commands without putting their text in the report. */
  installScriptSha256?: string
}

/** Third-party code copied into our files, which no lockfile shows. */
export interface VendoredCode {
  path: string
  /** Where it runs, such as `gadget-client`. The same bytes in two places are two entries. */
  target: string
  name: string
  version: string
  license: string
  sha256: string
}

/** One revision. `facts` has no entry for a package that is not installed, which means unknown. */
export interface Side {
  lock: Lockfile
  /** Which packages may run their install script. */
  builds: ReadonlyMap<string, boolean>
  facts: ReadonlyMap<string, PackageFacts>
  vendored: readonly VendoredCode[]
}

/** An absent package, license or script fingerprint leaves the comparison incomplete. */
export function missingFacts({ lock, facts }: Side): string[] {
  return [...lock.packages.keys()].filter((id) => {
    const metadata = facts.get(id)
    return !metadata?.license.trim() || (metadata.installScript && !metadata.installScriptSha256)
  }).toSorted()
}

export type ChangeKind =
  | 'added' | 'removed' | 'integrity' | 'source' | 'license' | 'install-script' | 'resolution' | 'usage' | 'vendored'

export interface Change {
  kind: ChangeKind
  /** A `name@version`, a package name, a file or `workspace: package`. */
  subject: string
  /** Whether a workspace of ours asks for it, and not only another package. */
  direct: boolean
  detail: string
  /** The exact selection that a changed importer now needs reviewed. */
  selection?: { workspace: string; development: boolean; id: string }
}

/** Everything a reviewer has to know about, sorted. No change in version hides a change in content. */
export function compareDependencies(before: Side, after: Side): Change[] {
  return [
    ...comparePackages(before, after),
    ...compareBuilds(before.builds, after.builds),
    ...compareUsage(before.lock, after.lock),
    ...compareVendored(before.vendored, after.vendored),
  ].toSorted((a, b) => compareText(lineOf(a), lineOf(b)))
}

/** The same text for the same changes, so that a decision can name exactly what it covers. */
export const describeChanges = (changes: readonly Change[]): string => changes.map(lineOf).toSorted(compareText).join('\n')

const lineOf = ({ kind, subject, direct, detail }: Change): string => JSON.stringify([kind, subject, direct, detail])
const compareText = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0

function comparePackages(before: Side, after: Side): Change[] {
  const directly = directPackages(after.lock)
  const directlyBefore = directPackages(before.lock)
  const removed = [...before.lock.packages.keys()].filter((id) => !after.lock.packages.has(id))
    .map((subject): Change => ({ kind: 'removed', subject, direct: directlyBefore.has(subject), detail: 'no longer resolved' }))
  const kept = [...after.lock.packages].flatMap(([subject, now]): Change[] => {
    const was = before.lock.packages.get(subject)
    const direct = directly.has(subject)
    if (was === undefined) return [{ kind: 'added', subject, direct, detail: describePackage(now, after.facts.get(subject)) }]
    return differences(was, now, before.facts.get(subject), after.facts.get(subject)).map((change) => ({ ...change, subject, direct }))
  })
  return [...removed, ...kept]
}

function differences(
  was: ResolvedPackage, now: ResolvedPackage, factsBefore: PackageFacts | undefined, facts: PackageFacts | undefined,
): Pick<Change, 'kind' | 'detail'>[] {
  const pairs: [ChangeKind, string | undefined, string | undefined][] = [
    ['integrity', was.integrity ?? 'none', now.integrity ?? 'none'],
    ['source', was.source, now.source],
    ['resolution', was.dependsOn.join(', '), now.dependsOn.join(', ')],
    // Unknown on one side is not a difference.
    ['license', factsBefore?.license, facts?.license],
    ['install-script', factsBefore && scriptText(factsBefore), facts && scriptText(facts)],
  ]
  return pairs.flatMap(([kind, from, to]) => from === undefined || to === undefined || from === to ? [] : [{ kind, detail: `${from} → ${to}` }])
}

const scriptText = ({ installScript, installScriptSha256 }: PackageFacts): string =>
  installScript ? `install script sha256 ${installScriptSha256 ?? 'unknown'}` : 'no install script'

const describePackage = ({ integrity = 'no integrity', source }: ResolvedPackage, facts: PackageFacts | undefined): string =>
  [`license ${facts?.license ?? 'unknown'}`, facts ? scriptText(facts) : 'install script unknown', `from ${source}`, integrity].join(', ')

function compareBuilds(before: Side['builds'], after: Side['builds']): Change[] {
  const text = (allowed: boolean | undefined) => allowed === undefined ? 'not listed' : allowed ? 'allowed' : 'refused'
  return [...new Set([...before.keys(), ...after.keys()])].filter((name) => before.get(name) !== after.get(name))
    .map((subject) => ({
      kind: 'install-script', subject, direct: false,
      detail: `permission to run: ${text(before.get(subject))} → ${text(after.get(subject))}`,
    }))
}

/** Report the importers separately, even when a single new release is added in several workspaces. */
function compareUsage(before: Lockfile, after: Lockfile): Change[] {
  const was = usage(before)
  const now = usage(after)
  return [...new Set([...was.keys(), ...now.keys()])].flatMap((subject): Change[] => {
    const from = was.get(subject)
    const to = now.get(subject)
    if (from?.text === to?.text) return []
    return [{
      kind: 'usage', subject, direct: true, detail: `${from?.text ?? 'not used'} → ${to?.text ?? 'not used'}`,
      ...(to?.selection && { selection: to.selection }),
    }]
  })
}

function usage(lock: Lockfile) {
  return new Map([...lock.importers].flatMap(([workspace, direct]) => direct.map(({ name, target, development }) => {
    const what = target.kind === 'package' ? target.key : target.folder
    const selection = target.kind === 'package' ? { workspace, development, id: target.id } : undefined
    return [`${workspace}: ${name}`, { selection, text: `${what} for ${development ? 'development' : 'production'}` }] as const
  })))
}

/** The `name@version` of everything our own workspaces ask for. */
const directPackages = (lock: Lockfile): Set<string> =>
  new Set([...lock.importers.values()].flat().flatMap(({ target }) => target.kind === 'package' ? [target.id] : []))

function compareVendored(before: readonly VendoredCode[], after: readonly VendoredCode[]): Change[] {
  const text = (code: VendoredCode | undefined) =>
    code === undefined ? 'absent' : `${code.name}@${code.version} in ${code.target}, license ${code.license}, sha256 ${code.sha256}`
  const key = (code: VendoredCode) => JSON.stringify([code.path, code.target])
  const was = new Map(before.map((code) => [key(code), code]))
  const now = new Map(after.map((code) => [key(code), code]))
  return [...new Set([...was.keys(), ...now.keys()])].flatMap((key): Change[] => {
    const subject = (was.get(key) ?? now.get(key))?.path ?? key
    const [from, to] = [text(was.get(key)), text(now.get(key))]
    return from === to ? [] : [{ kind: 'vendored', subject, direct: true, detail: `${from} → ${to}` }]
  })
}
