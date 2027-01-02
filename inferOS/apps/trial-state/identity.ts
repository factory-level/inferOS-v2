import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'

const hash = z.string().regex(/^[0-9a-f]{64}$/)
const name = z.string().regex(/^[\w.-]{1,64}$/)

/** Everything a run is pinned to. Two runs may share an owner and workspace name and still be unrelated. */
export const runIdentity = z.strictObject({
  runId: z.uuid(),
  /** Derived from the folder of the Git worktree, without revealing it. */
  worktreeId: name,
  owner: name,
  workspace: name,
  candidateCommit: z.string().regex(/^[0-9a-f]{40,64}$/),
  buildFingerprint: hash,
  fixtureFingerprint: hash,
})
export type RunIdentity = z.infer<typeof runIdentity>

/** Permission to use one attempt. A reset issues a new `sessionId`, which makes every older claim stale. */
export const claim = runIdentity.extend({ attemptId: z.uuid(), sessionId: z.uuid() })
export type Claim = z.infer<typeof claim>

/** The synthetic starting point of every attempt. */
export const baseline = z.strictObject({
  schemaVersion: z.literal(1),
  name,
  records: z.record(z.string(), z.string()),
  grants: z.record(z.string(), z.boolean()),
  /** The scripted answer of each fake service, the model included. None of them is ever contacted. */
  services: z.record(z.string(), z.string()),
})
export type Baseline = z.infer<typeof baseline>

export type RefusalCode =
  | 'not_a_trial_root' | 'limits_mismatch' | 'unsafe_build' | 'build_mismatch' | 'baseline_mismatch'
  | 'mismatched_claim' | 'stale_session' | 'not_active' | 'incompatible_snapshot'
  | 'queue_full' | 'budget_exhausted' | 'cleanup_held'

/** The operation was refused before it wrote anything to an attempt. */
export class Refusal extends Error {
  readonly code: RefusalCode
  constructor(code: RefusalCode, message: string) {
    super(`${code}: ${message}`)
    this.code = code
  }
}

/** Throws unless `actual` is exactly `expected`. Names the fields that differ, not their values. */
export function requireSameClaim(actual: Claim, expected: Claim): void {
  const differing = claim.keyof().options.filter((key) => actual[key] !== expected[key])
  if (differing.length === 0) return
  if (differing.length === 1 && differing[0] === 'sessionId') {
    throw new Refusal('stale_session', 'the attempt was reset or closed after this claim was issued')
  }
  throw new Refusal('mismatched_claim', `differs in ${differing.join(', ')}`)
}

export const sha256 = (content: string | Uint8Array): string => createHash('sha256').update(content).digest('hex')

/** The same for equal values, whatever the order of their keys. */
export function fingerprint(value: unknown): string {
  return sha256(JSON.stringify(value, (_key, part: unknown) =>
    part !== null && typeof part === 'object' && !Array.isArray(part)
      ? Object.fromEntries(Object.entries(part).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : part))
}

interface TreeFile { path: string; content: Uint8Array; executable: boolean }

/** Every file of a build. A link is refused, because it could lead out of the folder. */
export function readTree(folder: string): TreeFile[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return []
    const file = join(entry.parentPath, entry.name)
    if (!entry.isFile()) throw new Refusal('unsafe_build', 'a build may hold only files and folders')
    return [{
      path: file.slice(folder.length + 1), content: readFileSync(file), executable: (statSync(file).mode & 0o100) !== 0,
    }]
  }).toSorted((a, b) => (a.path < b.path ? -1 : 1))
}

export const fingerprintTree = (files: readonly TreeFile[]): string =>
  fingerprint(files.map(({ path, content, executable }) => [path, sha256(content), executable]))

export function writeTree(folder: string, files: readonly TreeFile[]): void {
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  for (const { path, content, executable } of files) {
    const file = join(folder, path)
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    writeFileSync(file, content, { mode: 0o600 })
    if (executable) chmodSync(file, 0o700)
  }
}

/** Names a worktree by its root folder, without revealing the path. */
export function identifyWorktree(root: string): string {
  if (!existsSync(join(root, '.git'))) throw new Error('name the root folder of a Git worktree')
  return sha256(realpathSync(root)).slice(0, 16)
}
