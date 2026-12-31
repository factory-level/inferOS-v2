import { homedir } from 'node:os'

const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/g,
  /\b(?:gh[pousr]_|github_pat_|glpat-|xox[a-z]-|lin_api_)[A-Za-z0-9_-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*/g,
]
const BEARER = /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi
const NAMED_VALUE = /\b([\w-]*(?:secret|token|password|passwd|api[-_]?key|access[-_]?key)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s"',;]+)/gi

/** Removes likely secrets and the home folder. It catches common formats, not every possible one. */
export function redact(text: string): string {
  let result = text
  for (const pattern of SECRETS) result = result.replaceAll(pattern, '<redacted>')
  return result
    .replaceAll(BEARER, '$1 <redacted>')
    .replaceAll(NAMED_VALUE, '$1<redacted>')
    .replaceAll(homedir(), '~')
}
