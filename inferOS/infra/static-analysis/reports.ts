/** Reads the reports a finished scan left in a folder. It never starts a scan and never uses the network. */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { Input } from '../../libs/static-analysis/report.ts'
import { readJson } from '../dependency-evidence/provenance.ts'

type Saved = Pick<Input, 'policy' | 'exceptions' | 'policyVersion' | 'manifest' | 'reports' | 'digest'>

// The names become file names, so only plain ones are read. The rules reject a policy with any other.
const listed = z.object({ languages: z.array(z.unknown()) })
const language = z.string().regex(/^[a-z-]+$/)

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

const textOf = (file: string) => existsSync(file) ? readFileSync(file, 'utf8') : undefined

/** Undefined when there is no file. Text that is not JSON becomes null, which no rule accepts. */
const parse = (text: string | undefined) => text === undefined ? undefined : readJson(text) ?? null

/** The scan in `input` and the policy in `policyFolder`, for `evaluate`. */
export function readReports(input: string, policyFolder: string): Saved {
  const policyText = textOf(join(policyFolder, 'policy.json'))
  const exceptionsText = textOf(join(policyFolder, 'exceptions.json'))
  const policy = parse(policyText)
  const languages = (listed.safeParse(policy).data?.languages ?? []).flatMap((name) => language.safeParse(name).data ?? [])
  const read = (...path: string[]) => parse(textOf(join(input, ...path)))
  return {
    policy,
    exceptions: parse(exceptionsText),
    policyVersion: sha256(JSON.stringify([policyText ?? null, exceptionsText ?? null])),
    manifest: read('manifest.json'),
    reports: Object.fromEntries(languages.map((name) => [name, {
      candidate: read('candidate', `${name}.sarif`),
      baseline: read('baseline', `${name}.sarif`),
      receipt: read(`receipt-${name}.json`),
    }])),
    digest: sha256,
  }
}
