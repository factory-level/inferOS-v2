/** Sorts the mutants in Stryker's JSON report by what they say about the tests. */
import { z } from 'zod'

const position = z.object({ line: z.int(), column: z.int() })

const mutant = z.object({
  mutatorName: z.string(),
  replacement: z.string().optional(),
  status: z.enum([
    'Killed', 'Timeout', 'Survived', 'NoCoverage', 'Ignored', 'RuntimeError', 'CompileError', 'Pending',
  ]),
  statusReason: z.string().optional(),
  location: z.object({ start: position, end: position }),
})

const mutationReport = z.object({
  files: z.record(z.string(), z.object({ source: z.string(), mutants: z.array(mutant) })),
})

export interface Mutant {
  file: string
  line: number
  mutator: string
  original: string
  replacement: string
  reason?: string
}

export interface Findings {
  /** A test failed or hung, as it should. */
  detected: Mutant[]
  /** Tests ran the changed code and still passed. */
  survived: Mutant[]
  /** No test ran the changed code. */
  uncovered: Mutant[]
  /** Reviewed as changing nothing a caller can see, in a "Stryker disable" comment. */
  equivalent: Mutant[]
  /** Left out of the run without being called equivalent. */
  unexplained: Mutant[]
  /** Stryker reached no verdict. */
  unjudged: Mutant[]
}

/** How the reason in a "Stryker disable" comment must start. */
const EQUIVALENT = /^equivalent:\s*(?=\S)/i

/** Throws if the report is malformed or has no mutants for one of the files in `scope`. */
export function readReport(json: string, scope: readonly string[]): Findings {
  const { files } = mutationReport.parse(JSON.parse(json))
  for (const file of scope) {
    if (!files[file]?.mutants.length) throw new Error(`the report has no mutants for ${file}`)
  }

  const findings: Findings = {
    detected: [], survived: [], uncovered: [], equivalent: [], unexplained: [], unjudged: [],
  }
  for (const [file, { source, mutants }] of Object.entries(files)) {
    for (const each of mutants) {
      const { start, end } = each.location
      findings[kindOf(each)].push({
        file,
        line: start.line,
        mutator: each.mutatorName,
        original: textBetween(source, start, end),
        replacement: each.replacement ?? '',
        ...(each.statusReason !== undefined && { reason: each.statusReason.replace(EQUIVALENT, '') }),
      })
    }
  }
  return findings
}

function kindOf({ status, statusReason = '' }: z.infer<typeof mutant>): keyof Findings {
  switch (status) {
    case 'Killed':
    case 'Timeout':
      return 'detected'
    case 'Survived':
      return 'survived'
    case 'NoCoverage':
      return 'uncovered'
    case 'Ignored':
      return EQUIVALENT.test(statusReason) ? 'equivalent' : 'unexplained'
    case 'RuntimeError':
    case 'CompileError':
    case 'Pending':
      return 'unjudged'
  }
}

type Position = z.infer<typeof position>

/** Lines and columns count from 1, and `end` is just past the last character. */
function textBetween(source: string, start: Position, end: Position): string {
  const lines = source.split('\n').slice(start.line - 1, end.line)
  const last = lines.length - 1
  return lines
    .map((line, index) => line.slice(index === 0 ? start.column - 1 : 0, index === last ? end.column - 1 : undefined))
    .join('\n')
}

/** 0 when every mutant is detected or equivalent, 1 for a gap in the tests, 2 without a full verdict. */
export function exitCodeFor(findings: Findings): 0 | 1 | 2 {
  if (findings.survived.length + findings.uncovered.length + findings.unexplained.length > 0) return 1
  return findings.unjudged.length > 0 || findings.detected.length === 0 ? 2 : 0
}

const HEADINGS: Record<keyof Findings, string> = {
  detected: 'Detected',
  survived: 'Survived: tests ran this code but did not notice the change',
  uncovered: 'Survived: no test runs this code',
  equivalent: 'Equivalent: reviewed, a caller cannot see the change',
  unexplained: 'Left out without an "equivalent:" reason',
  unjudged: 'No verdict: Stryker could not test the change',
}

/** Detected mutants are only counted unless `all` is set. */
export function format(findings: Findings, all = false): string {
  const sections = [
    section('survived'), section('uncovered'), section('unexplained'), section('unjudged'), section('equivalent'),
    all ? section('detected') : `${HEADINGS.detected}: ${findings.detected.length}`,
  ]
  return sections.join('\n')

  function section(kind: keyof Findings): string {
    const mutants = findings[kind]
    return [`${HEADINGS[kind]}: ${mutants.length}`, ...mutants.map(describeMutant)].join('\n')
  }
}

function describeMutant({ file, line, mutator, original, replacement, reason }: Mutant): string {
  const change = `  ${file}:${line} ${mutator}: ${oneLine(original)} → ${oneLine(replacement)}`
  return reason === undefined ? change : `${change}\n    ${oneLine(reason)}`
}

function oneLine(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > 100 ? `${line.slice(0, 99)}…` : line
}
