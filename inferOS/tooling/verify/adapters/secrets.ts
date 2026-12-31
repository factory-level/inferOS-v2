import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { gitleaksPath } from '../gitleaks.ts'
import { changedFiles } from '../repository.ts'
import { excerpt, runTool } from './tool.ts'

/** Fingerprints of findings a person has reviewed and found harmless. */
const ACCEPTED_FILE = 'inferOS/tooling/verify/accepted-secrets.txt'
const CONFIG_FILE = 'inferOS/tooling/verify/gitleaks.toml'

/** Gitleaks uses 1 for its own errors too, so leaks get another code. */
const LEAKS_FOUND = 3

// Only the fields that are safe to show. The secret itself is never read.
const leakReport = z.array(z.object({
  RuleID: z.string(), File: z.string(), StartLine: z.number(), Commit: z.string(), Fingerprint: z.string(),
}))

/** Reads a Gitleaks JSON report. */
export function readLeaks(text: string): string[] {
  const json: unknown = JSON.parse(text)
  return leakReport.parse(json).map(({ RuleID, File, StartLine, Commit, Fingerprint }) =>
    `${File}:${StartLine} ${RuleID}: possible secret`
    + `${Commit === '' ? '' : ` in commit ${Commit.slice(0, 12)}`} (fingerprint ${Fingerprint})`)
}

/**
 * Scans every commit since `base`, because a secret that was removed again is still published, and
 * the changed files as they are now, because an edit may not be committed yet.
 */
export async function check(root: string, base: string): Promise<string[]> {
  const gitleaks = gitleaksPath()
  const scratch = mkdtempSync(join(tmpdir(), 'inferos-secrets-'))
  const scan = (name: string, cwd: string, args: string[]): string[] => {
    const file = join(scratch, `${name}.json`)
    const result = runTool(gitleaks, [
      ...args, '--no-banner', '--redact', '--exit-code', String(LEAKS_FOUND), '--ignore-gitleaks-allow',
      '--config', join(root, CONFIG_FILE), '--gitleaks-ignore-path', join(root, ACCEPTED_FILE), '--report-format', 'json', '--report-path', file,
    ], cwd)
    if (result.code !== 0 && result.code !== LEAKS_FOUND) throw new Error(`Gitleaks, ${excerpt(result)}`)
    const leaks = readLeaks(readFileSync(file, 'utf8'))
    if ((result.code === LEAKS_FOUND) !== (leaks.length > 0)) throw new Error('Gitleaks contradicted its own report')
    return leaks
  }
  try {
    const files = join(scratch, 'files')
    mkdirSync(files)
    for (const path of changedFiles(root, base)) {
      mkdirSync(dirname(join(files, path)), { recursive: true })
      copyFileSync(join(root, path), join(files, path))
    }
    return [...new Set([
      ...scan('commits', root, ['git', `--log-opts=${base}..HEAD`, '.']),
      ...scan('files', files, ['dir', '.']),
    ])]
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}
