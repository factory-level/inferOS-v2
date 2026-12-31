// Turns a stage's output into the few lines worth reporting. Reports are public, so every line is
// scrubbed, and lines that name no place in the repository are dropped.

const SHOWN_LINES = 20
const LINE_LENGTH = 300

const REDACTED = '[redacted]'
const SECRETS = [
  /\b(?:sk|pk|rk)-[\w-]{16,}/g,
  /\bgh[pousr]_\w{16,}|\bgithub_pat_\w{16,}/g,
  /\bxox[abeprs]-[\w-]{10,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bAIza[\w-]{30,}/g,
  /\blin_api_\w{16,}/g,
  /\beyJ[\w-]{10,}\.[\w-]+\.[\w-]*/g,
  /(?<=\bbearer\s)\S+/gi,
  /(?<=:\/\/)[^\s/@]+(?=@)/g,
  // Anything long that mixes letters and digits, such as a key without a known prefix.
  /\b(?=\w*\d)(?=\w*[A-Za-z])\w{32,}\b/g,
]
const HOME = /(?:\/home|\/Users)\/[^/\s:'"]+/g

/** Removes token-like text and personal folders. */
export function scrub(text: string): string {
  return SECRETS.reduce((result, pattern) => result.replace(pattern, REDACTED), text).replace(HOME, '~')
}

const PLACE = /[\w@.*-]+\/[\w@./*-]*\.\w+|^\s*[\w.-]+\.\w+:/
/** Lines shown when none names a place, such as a missing setting. */
const UNPLACED_LINES = 5
const STACK_FRAME = /^\s*at\s/
const FAILED_CASE = /^\s*FAIL\b/
const NO_VERDICT = /incomplete|could not run|error:/i

const tidy = (line: string) => scrub(line.trimEnd()).slice(0, LINE_LENGTH)
// A minified line can be huge, and the patterns below are slow on those.
const linesOf = (output: string) =>
  output.split('\n').filter((line) => line.trim() !== '').map((line) => line.slice(0, LINE_LENGTH * 10))

/** What a failed stage found, and how many lines were left out. */
export function readFindings(output: string): { findings: string[]; omitted: number } {
  const lines = linesOf(output)
  const placed = lines.filter((line) =>
    !STACK_FRAME.test(line) && (PLACE.test(line) || FAILED_CASE.test(line)))
  const chosen = placed.length > 0 ? placed : lines.slice(-UNPLACED_LINES)
  return {
    findings: chosen.slice(0, SHOWN_LINES).map(tidy),
    omitted: Math.max(0, chosen.length - SHOWN_LINES),
  }
}

/** Lines a stage marks with `note: ` for a person to see even when it passes. */
export function readNotes(output: string): string[] {
  return linesOf(output).filter((line) => line.startsWith('note: ')).slice(0, SHOWN_LINES).map(tidy)
}

/**
 * Whether Node ended the script because of an error nobody caught. Node exits with 1 then, which
 * would read as a violation, but the check reached no verdict.
 */
export const isCrash = (output: string): boolean => /^Node\.js v\d+\.\d+\.\d+\S*$/.test(linesOf(output).at(-1) ?? '')

/** The line that best says why a stage reached no verdict. */
export function readReason(output: string): string {
  const lines = linesOf(output)
  return tidy(lines.find((line) => NO_VERDICT.test(line)) ?? lines.at(-1) ?? 'it printed nothing')
}
