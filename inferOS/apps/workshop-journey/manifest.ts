import { existsSync, readFileSync } from 'node:fs'
import { z } from 'zod'
import { Incomplete, parseJson } from './outcome.ts'

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
const label = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/)

const schema = z.object({
  runId: label,
  worktreeId: label,
  /** The synthetic Workshop username that owns the workspace. */
  owner: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  /** The id of the Workshop workspace that holds the fixture. */
  workspace: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
  url: z.string().refine(isLoopbackOrigin),
  candidateCommit: z.string().regex(/^[0-9a-f]{40}$/),
})

/** One disposable local instance. Any other field in the file is dropped and never recorded. */
export type Manifest = z.infer<typeof schema>

/** Only `http://<loopback>:<port>`, with no user, path or query. */
export function isLoopbackOrigin(value: string): boolean {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  return url.protocol === 'http:' && LOOPBACK.has(url.hostname) && url.port !== '' &&
    (value === url.origin || value === `${url.origin}/`)
}

export function parseManifest(value: unknown): Manifest {
  if (value === undefined) throw new Incomplete('the run manifest is missing')
  const result = schema.safeParse(value)
  if (result.success) return { ...result.data, url: new URL(result.data.url).origin }
  // Names only: a value may be something that should not be printed.
  const fields = [...new Set(result.error.issues.map(({ path }) => path.join('.') || 'the whole file'))]
  throw new Incomplete(`the manifest is not usable: check ${fields.join(', ')}`)
}

/** The manifest at `path`. Anything short of a usable one leaves the run incomplete. */
export const loadRun = (path: string): Manifest => parseManifest(existsSync(path) ? parseJson(readFileSync(path, 'utf8'), 'run manifest') : undefined)
