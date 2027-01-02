/**
 * What one isolated Workshop run is: which code, which attempt, whose, where, and how much it may use.
 * It has no field for a credential, a conversation or a setting, and an unknown field is refused.
 * Imports nothing. See docs/workshop-run.md.
 */

/** A dry run uses a made-up session. Only a live run can prove anything about a real account. */
export type RunMode = 'dry-run' | 'live'

export interface RunLimits {
  /** How many attempts the run may start, the first one included. */
  attempts: number
  /** Session time in all attempts together. */
  activeMs: number
  /** `null` is no limit. */
  tokens: number | null
  costUsd: number | null
}

export interface RunPorts {
  /** Where this copy of the Workshop answers. */
  workshop: number
  /** Where its local host process answers. */
  bridge: number
}

/** Relative to a folder only the launcher knows, so that no home folder is written down. */
export interface RunPaths {
  /** The developer's state. Attempts get a copy and never write here. */
  durable: string
  /** This attempt's own state. Deleted when the attempt is over. */
  attempt: string
  /** Kept when the attempt is over. */
  evidence: string
}

/** Something a verifier has to report on before the run can pass. */
export interface Artifact {
  kind: string
  path: string
}

export interface RunManifest {
  schema: 'workshop-run/v1'
  mode: RunMode
  /** The task's name in docs/agent-worktrees.md. */
  worktreeId: string
  baseCommit: string
  /** Changed code is another candidate, and needs another run. */
  candidateCommit: string
  buildFingerprint: string
  runId: string
  attemptId: string
  /** A local name for the developer. Never an email address or an account. */
  owner: string
  /** A local label. Only the host process knows which Workspace it stands for. */
  workspace: string
  ports: RunPorts
  paths: RunPaths
  /** Made up by the host process, which alone knows the client's session. `null` until one is attached. */
  sessionRef: string | null
  limits: RunLimits
  artifacts: readonly Artifact[]
}

export interface ManifestInput extends Omit<RunManifest, 'schema' | 'attemptId' | 'paths' | 'sessionRef' | 'artifacts'> {
  artifacts: readonly { kind: string; file: string }[]
}

export type ParsedManifest = { ok: true; manifest: RunManifest } | { ok: false; problems: readonly string[] }

const COMMIT = /^[a-f0-9]{40}$/
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/
const FILE = /^[a-z0-9][a-z0-9.-]{0,62}$/
const SESSION_REF = /^session-[a-z0-9]{8,32}$/

/** Shared with the lifecycle, which attaches sessions. */
export const isSessionRef = (value: unknown): value is string => typeof value === 'string' && SESSION_REF.test(value)

export const attemptNumber = (attemptId: string): number => Number(attemptId.slice('attempt-'.length))

/** Where a run keeps things. The layout is fixed, so nobody can point an attempt at developer state. */
const layout = (worktreeId: string, runId: string, attemptId: string): RunPaths => ({
  durable: `worktrees/${worktreeId}/state`,
  attempt: `runs/${runId}/${attemptId}/state`,
  evidence: `runs/${runId}/${attemptId}/evidence`,
})

/** The manifest of a first attempt. Throws if `input` breaks a rule. */
export function buildManifest(input: ManifestInput): RunManifest {
  return assemble(input, 'attempt-1')
}

/** The same run and code with a new attempt's folders and no session. */
export function nextAttempt({ paths, artifacts, attemptId, ...run }: RunManifest): RunManifest {
  const files = artifacts.map(({ kind, path }) => ({ kind, file: path.slice(paths.evidence.length + 1) }))
  return assemble({ ...run, artifacts: files }, `attempt-${attemptNumber(attemptId) + 1}`)
}

function assemble(input: ManifestInput, attemptId: string): RunManifest {
  const paths = layout(input.worktreeId, input.runId, attemptId)
  const artifacts = input.artifacts.map(({ kind, file }) => ({ kind, path: `${paths.evidence}/${file}` }))
  const parsed = parseManifest({ ...input, schema: 'workshop-run/v1', attemptId, paths, sessionRef: null, artifacts })
  if (!parsed.ok) throw new Error(`not a run manifest: ${parsed.problems.join('; ')}`)
  return parsed.manifest
}

/** Checks a manifest from a file or another process. A problem names the field and never repeats its value. */
export function parseManifest(value: unknown): ParsedManifest {
  const problems: string[] = []
  const report = (field: string, problem: string): void => {
    problems.push(`${field}: ${problem}`)
  }
  const object = (field: string, found: unknown, keys: readonly string[]): Record<string, unknown> | undefined => {
    if (!isObject(found)) {
      report(field || 'manifest', 'must be an object')
      return undefined
    }
    for (const key of Object.keys(found)) {
      if (keys.includes(key)) continue
      // A key can hold anything too, so only one that looks like a name is repeated.
      const name = /^[A-Za-z]{1,30}$/.test(key) ? key : '(unnamed)'
      report(field ? `${field}.${name}` : name, 'unknown field')
    }
    return found
  }
  const text = (field: string, found: unknown, pattern: RegExp, expected: string): string => {
    if (typeof found === 'string' && pattern.test(found)) return found
    report(field, `must be ${expected}`)
    return ''
  }
  const whole = (field: string, found: unknown, min: number, max: number): number => {
    if (typeof found === 'number' && Number.isSafeInteger(found) && found >= min && found <= max) return found
    report(field, `must be a whole number from ${min} to ${max}`)
    return min
  }

  const run = object('', value, [
    'schema', 'mode', 'worktreeId', 'baseCommit', 'candidateCommit', 'buildFingerprint', 'runId', 'attemptId',
    'owner', 'workspace', 'ports', 'paths', 'sessionRef', 'limits', 'artifacts',
  ])
  if (!run) return { ok: false, problems }

  if (run['schema'] !== 'workshop-run/v1') report('schema', 'must be workshop-run/v1')
  if (run['mode'] !== 'dry-run' && run['mode'] !== 'live') report('mode', 'must be dry-run or live')
  const mode: RunMode = run['mode'] === 'live' ? 'live' : 'dry-run'
  const worktreeId = text('worktreeId', run['worktreeId'], SLUG, 'a task name, such as my-task')
  const baseCommit = text('baseCommit', run['baseCommit'], COMMIT, 'a full commit ID')
  const candidateCommit = text('candidateCommit', run['candidateCommit'], COMMIT, 'a full commit ID')
  const buildFingerprint = text('buildFingerprint', run['buildFingerprint'], /^sha256:[a-f0-9]{64}$/, 'sha256: and 64 hex digits')
  const runId = text('runId', run['runId'], /^run-[a-z0-9]{6,32}$/, 'run- and 6 to 32 letters or digits')
  const attemptId = text('attemptId', run['attemptId'], /^attempt-[1-9]\d{0,2}$/, 'attempt- and a number from 1')
  const owner = text('owner', run['owner'], /^dev-[a-z0-9-]{1,32}$/, 'dev- and a local name')
  const workspace = text('workspace', run['workspace'], /^ws-[a-z0-9-]{1,40}$/, 'ws- and a local label')
  const sessionRef = isSessionRef(run['sessionRef']) ? run['sessionRef'] : null
  if (run['sessionRef'] !== sessionRef) report('sessionRef', 'must be null, or session- and 8 to 32 letters or digits')

  const ports: RunPorts = { workshop: 0, bridge: 0 }
  const foundPorts = object('ports', run['ports'], ['workshop', 'bridge'])
  if (foundPorts) {
    ports.workshop = whole('ports.workshop', foundPorts['workshop'], 1024, 65_535)
    ports.bridge = whole('ports.bridge', foundPorts['bridge'], 1024, 65_535)
    if (ports.workshop === ports.bridge) report('ports', 'must differ')
  }

  const limits: RunLimits = { attempts: 1, activeMs: 1, tokens: null, costUsd: null }
  const foundLimits = object('limits', run['limits'], ['attempts', 'activeMs', 'tokens', 'costUsd'])
  if (foundLimits) {
    const { tokens, costUsd } = foundLimits
    limits.attempts = whole('limits.attempts', foundLimits['attempts'], 1, 100)
    limits.activeMs = whole('limits.activeMs', foundLimits['activeMs'], 1, Number.MAX_SAFE_INTEGER)
    if (tokens !== null) limits.tokens = whole('limits.tokens', tokens, 1, Number.MAX_SAFE_INTEGER)
    if (typeof costUsd === 'number' && Number.isFinite(costUsd) && costUsd > 0) limits.costUsd = costUsd
    else if (costUsd !== null) report('limits.costUsd', 'must be null or more than 0')
  }

  const paths = layout(worktreeId, runId, attemptId)
  const foundPaths = object('paths', run['paths'], ['durable', 'attempt', 'evidence'])
  // Without the three IDs there is no telling what the paths should be.
  if (foundPaths && worktreeId && runId && attemptId) {
    for (const name of ['durable', 'attempt', 'evidence'] as const) {
      if (foundPaths[name] !== paths[name]) report(`paths.${name}`, `must be ${paths[name]}`)
    }
  }

  const artifacts: Artifact[] = []
  const foundArtifacts = Array.isArray(run['artifacts']) ? Array.from<unknown>(run['artifacts']) : []
  if (foundArtifacts.length === 0) report('artifacts', 'must be a list with at least one entry')
  for (const [index, entry] of foundArtifacts.entries()) {
    const field = `artifacts[${index}]`
    const artifact = object(field, entry, ['kind', 'path'])
    if (!artifact) continue
    const kind = text(`${field}.kind`, artifact['kind'], SLUG, 'a short name, such as server-log')
    const { path } = artifact
    const folder = `${paths.evidence}/`
    if (typeof path === 'string' && path.startsWith(folder) && FILE.test(path.slice(folder.length))) artifacts.push({ kind, path })
    else report(`${field}.path`, 'must be a file directly in the evidence folder')
  }
  for (const key of ['kind', 'path'] as const) {
    if (new Set(artifacts.map((artifact) => artifact[key])).size < artifacts.length) report('artifacts', `each ${key} must appear once`)
  }

  if (problems.length > 0) return { ok: false, problems }
  return {
    ok: true,
    manifest: {
      schema: 'workshop-run/v1', mode, worktreeId, baseCommit, candidateCommit, buildFingerprint, runId, attemptId,
      owner, workspace, ports, paths, sessionRef, limits, artifacts,
    },
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
