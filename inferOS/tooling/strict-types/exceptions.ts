import { z } from 'zod'
import type { Finding } from './escapes.ts'

const exceptionsFile = z.strictObject({
  exceptions: z.array(z.strictObject({
    file: z.string().min(1),
    rule: z.string().min(1),
    /** The trimmed source line. */
    code: z.string().min(1),
    reason: z.string().trim().min(10),
  })),
})

/** One reviewed escape. It covers a single finding, so a second identical line needs its own entry. */
export type Exception = z.infer<typeof exceptionsFile>['exceptions'][number]

/** Reads the exceptions file. Throws if it is malformed. */
export function parseExceptions(json: string): Exception[] {
  return exceptionsFile.parse(JSON.parse(json)).exceptions
}

/** Drops the findings that were reviewed, and reports exceptions that no longer match anything. */
export function applyExceptions(findings: Finding[], exceptions: Exception[], exceptionsPath: string): Finding[] {
  const unused = [...exceptions]
  const remaining = findings.filter(({ file, rule, code }) => {
    const index = unused.findIndex((one) => one.file === file && one.rule === rule && one.code === code)
    if (index >= 0) unused.splice(index, 1)
    return index < 0
  })
  return [...remaining, ...unused.map(({ file, rule, code }) => ({
    file: exceptionsPath, line: 1, rule: 'stale-exception', code,
    message: `remove the ${rule} entry for ${file}: it matches nothing`,
  }))]
}
