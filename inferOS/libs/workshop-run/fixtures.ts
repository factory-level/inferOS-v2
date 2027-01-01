/** Made-up runs for tests and demonstrations. */
import { buildManifest, type ManifestInput, type RunManifest } from './manifest.ts'

export const syntheticInput: ManifestInput = {
  mode: 'dry-run',
  worktreeId: 'demo-a',
  baseCommit: 'a'.repeat(40),
  candidateCommit: 'b'.repeat(40),
  buildFingerprint: `sha256:${'1'.repeat(64)}`,
  runId: 'run-demo01',
  owner: 'dev-synthetic',
  workspace: 'ws-demo-a',
  ports: { workshop: 8790, bridge: 8791 },
  limits: { attempts: 3, activeMs: 60_000, tokens: 1000, costUsd: null },
  artifacts: [{ kind: 'browser-check', file: 'browser-check.json' }, { kind: 'server-log', file: 'server.log' }],
}

/** A second copy of InferOS that shares nothing with the first. */
export const secondInput: ManifestInput = {
  ...syntheticInput,
  worktreeId: 'demo-b', runId: 'run-demo02', workspace: 'ws-demo-b', ports: { workshop: 8800, bridge: 8801 },
}

export const syntheticManifest = (change: Partial<ManifestInput> = {}): RunManifest =>
  buildManifest({ ...syntheticInput, ...change })
