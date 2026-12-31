import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { git } from '../repository.ts'
import { excerpt, runTool } from './tool.ts'

const ACCEPTED_FILE = 'inferOS/tooling/verify/accepted-advisories.json'
const UPSTREAM_FILE = 'inferOS/upstream.json'

/** What `pnpm audit` reads. */
const AUDITED_FILES = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']

const auditReport = z.object({
  advisories: z.record(z.string(), z.object({
    github_advisory_id: z.string(),
    module_name: z.string(),
    severity: z.string(),
    findings: z.array(z.object({ version: z.string() })).min(1),
  })),
  // Present only when the registry answered.
  metadata: z.object({ vulnerabilities: z.record(z.string(), z.number()) }),
})

const acceptedAdvisories = z.array(z.strictObject({
  id: z.string().startsWith('GHSA-'),
  package: z.string().min(1),
  reason: z.string().min(1),
}))

const upstreamPin = z.object({ commit: z.string().regex(/^[0-9a-f]{40}$/) })

const BLOCKING = new Set(['high', 'critical'])

/** One vulnerable version of one package. */
export interface Vulnerability {
  id: string
  name: string
  version: string
  severity: string
}

/** Reads the high and critical advisories in the output of `pnpm audit --json`. */
export function readAudit(audit: string): Vulnerability[] {
  const json: unknown = JSON.parse(audit)
  return Object.values(auditReport.parse(json).advisories)
    .filter(({ severity }) => BLOCKING.has(severity))
    .flatMap(({ github_advisory_id: id, module_name: name, severity, findings }) =>
      [...new Set(findings.map(({ version }) => version))].map((version) => ({ id, name, version, severity })))
}

const keyOf = ({ id, name, version }: Vulnerability) => `${id} ${name} ${version}`
const describe = ({ id, name, version, severity }: Vulnerability) =>
  `pnpm-lock.yaml: ${name} ${version} has a ${severity} advisory, ${id}`

/**
 * Splits what we ship into what the fork added, which blocks, and what the pinned upstream commit
 * already had in the same version. An accepted advisory covers one package.
 */
export function compareWithUpstream(
  ours: readonly Vulnerability[], upstream: readonly Vulnerability[], accepted: string,
): { added: string[]; inherited: string[] } {
  const acceptedJson: unknown = JSON.parse(accepted)
  const allowed = new Set(acceptedAdvisories.parse(acceptedJson).map((entry) => `${entry.id} ${entry.package}`))
  const known = new Set(upstream.map(keyOf))
  const open = ours.filter(({ id, name }) => !allowed.has(`${id} ${name}`))
  return {
    added: open.filter((each) => !known.has(keyOf(each))).map(describe),
    inherited: open.filter((each) => known.has(keyOf(each))).map(describe),
  }
}

function audit(folder: string): Vulnerability[] {
  const result = runTool('pnpm', ['audit', '--json'], folder)
  try {
    return readAudit(result.stdout)
  } catch (error) {
    throw new Error(`pnpm audit gave no usable answer, ${excerpt(result)}`, { cause: error })
  }
}

export async function check(root: string): Promise<string[]> {
  const pin: unknown = JSON.parse(readFileSync(join(root, UPSTREAM_FILE), 'utf8'))
  const { commit } = upstreamPin.parse(pin)
  const scratch = mkdtempSync(join(tmpdir(), 'inferos-upstream-'))
  try {
    for (const file of AUDITED_FILES) writeFileSync(join(scratch, file), git(root, 'show', `${commit}:${file}`))
    const { added, inherited } = compareWithUpstream(
      audit(root), audit(scratch), readFileSync(join(root, ACCEPTED_FILE), 'utf8'))
    // Not ours to fix in place, but a pass must not hide them.
    for (const line of inherited) console.log(`note: from upstream, ${line}`)
    return added
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}
