import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { excerpt, runTool } from './tool.ts'

const ACCEPTED_FILE = 'inferOS/tooling/verify/accepted-advisories.json'

const auditReport = z.object({
  advisories: z.record(z.string(), z.object({
    github_advisory_id: z.string(),
    module_name: z.string(),
    severity: z.string(),
  })),
  // Present only when the registry answered.
  metadata: z.object({ vulnerabilities: z.record(z.string(), z.number()) }),
})

const acceptedAdvisories = z.array(z.strictObject({
  id: z.string().startsWith('GHSA-'),
  package: z.string().min(1),
  reason: z.string().min(1),
}))

const BLOCKING = new Set(['high', 'critical'])

/** Reads the output of `pnpm audit --json`. An accepted advisory covers one package. */
export function readAudit(audit: string, accepted: string): string[] {
  const auditJson: unknown = JSON.parse(audit)
  const acceptedJson: unknown = JSON.parse(accepted)
  const { advisories } = auditReport.parse(auditJson)
  const allowed = new Set(acceptedAdvisories.parse(acceptedJson).map((entry) => `${entry.id} ${entry.package}`))
  return Object.values(advisories)
    .filter(({ severity, github_advisory_id: id, module_name: name }) =>
      BLOCKING.has(severity) && !allowed.has(`${id} ${name}`))
    .map(({ severity, github_advisory_id: id, module_name: name }) =>
      `pnpm-lock.yaml: ${name} has a ${severity} advisory, ${id}`)
}

export async function check(root: string): Promise<string[]> {
  const accepted = readFileSync(join(root, ACCEPTED_FILE), 'utf8')
  const result = runTool('pnpm', ['audit', '--json'], root)
  try {
    return readAudit(result.stdout, accepted)
  } catch (error) {
    throw new Error(`pnpm audit gave no usable answer, ${excerpt(result)}`, { cause: error })
  }
}
