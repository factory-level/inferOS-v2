import { createHash } from 'node:crypto'
import { z } from 'zod'
import { inspect, OFFLINE, outcome } from './stages.ts'

const gitId = z.string().regex(/^[a-f0-9]{40}$/)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const version = z.string().regex(/^\d+\.\d+\.\d+[\w.+-]*$/)
const count = z.int().nonnegative()
const advisoryPins = z.strictObject({ commit: gitId, upstream: gitId, lockfile: digest, acceptedAdvisories: digest })
const inputs = advisoryPins.extend({
  tree: gitId, base: gitId, platform: z.string().regex(/^[\w.+-]+$/),
  node: version, pnpm: version, vitePlus: version, typescript: version, wrangler: version, gitleaks: version,
  modelRevision: gitId, modelFiles: digest, indexVersion: z.int().positive(), indexModelRevision: gitId,
  indexEntries: z.int().positive(), indexContent: digest,
})
const path = z.string().regex(/^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*$/)
const profile = z.strictObject({
  inputs, releaseId: z.string().regex(/^[\w.-]+$/), files: z.array(path).min(2),
}).refine(({ files, inputs }) => files.includes('manifest.json') && new Set(files).size === files.length
  && inputs.modelRevision === inputs.indexModelRevision)

const timed = outcome.extend({ milliseconds: count })
const phase = z.strictObject({
  stages: z.array(timed.extend({ networkAttempts: count.nullable().default(null) })),
  files: z.array(z.strictObject({ path, base64: z.base64() })),
})
const observation = z.strictObject({ input: digest, key: digest, hit: z.boolean() })
const checkout = z.strictObject({
  slot: z.enum(['a', 'b']), run: z.uuid(), inputs, cleanBefore: z.boolean(), cleanAfter: z.boolean(),
  networkBlocked: z.boolean(), cold: phase, warm: phase,
  probe: z.strictObject({ cold: observation, warm: observation, changed: observation,
    unchanged: observation, networkAttempts: count.nullable() }),
})
const advisory = z.strictObject({ pins: advisoryPins, checkedAt: z.iso.datetime(), result: timed })
export interface Pair {
  profile: z.infer<typeof profile>
  a: z.infer<typeof checkout>
  b: z.infer<typeof checkout>
  advisory: z.infer<typeof advisory> | null
}

const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')
const manifest = z.looseObject({ createdAt: z.iso.datetime(), commit: gitId, releaseId: z.string(), wranglerVersion: version })

/** Recompute every digest from the supplied bytes. Only the manifest's root timestamp may vary. */
function normalized(files: Pair['a']['cold']['files'], expected: Pair['profile']) {
  const hashes = new Map<string, string>()
  for (const file of files) {
    if (hashes.has(file.path) || !expected.files.includes(file.path)) return
    const bytes = Buffer.from(file.base64, 'base64')
    if (file.path !== 'manifest.json') hashes.set(file.path, sha(bytes))
    else {
      try {
        const json: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
        const parsed = manifest.parse(json)
        if (parsed.commit !== expected.inputs.commit || parsed.releaseId !== expected.releaseId
          || parsed.wranglerVersion !== expected.inputs.wrangler) return
        hashes.set(file.path, sha(JSON.stringify({ ...parsed, createdAt: undefined })))
      } catch { return }
    }
  }
  if (hashes.size !== expected.files.length) return
  return sha(JSON.stringify(expected.files.toSorted().map(name => [name, hashes.get(name)])))
}

function invalidation({ cold, warm, changed, unchanged }: Pair['a']['probe']) {
  return !cold.hit && warm.hit && cold.input === warm.input && cold.key === warm.key
    && !changed.hit && changed.input !== cold.input && changed.key !== cold.key
    && unchanged.hit && unchanged.input === cold.input && unchanged.key === cold.key
}

function checkAdvisory(value: unknown, expected: Pair['profile'], now: number) {
  const read = advisory.safeParse(value)
  if (!read.success) return { status: 'incomplete', reason: 'dependencies missing or malformed' }
  const { pins, checkedAt, result } = read.data
  const age = now - Date.parse(checkedAt)
  const issues = inspect(['dependencies'], [result])
  const wanted = new Map(Object.entries(expected.inputs))
  const mismatch = Object.entries(pins).some(([key, pin]) => wanted.get(key) !== pin)
  if (mismatch || !Number.isFinite(age) || age < 0 || age >= 86_400_000 || issues.incomplete.length > 0) {
    return { status: 'incomplete', checkedAt, reason: 'dependencies stale, mismatched or unavailable' }
  }
  return { status: result.status, checkedAt, milliseconds: result.milliseconds }
}

const envelope = z.strictObject({ profile, a: z.unknown().optional(), b: z.unknown().optional(), advisory: z.unknown().optional() })

/** Checks supplied observations only. The collector and its isolation remain separate review obligations. */
export function compare(value: unknown, now: number) {
  const failed: string[] = []
  const incomplete: string[] = []
  const read = envelope.safeParse(value)
  if (!read.success) {
    incomplete.push('invalid setup ' + (read.error.issues[0]?.path.join('.') || 'record'))
    return { verdict: 'incomplete', offline: 'incomplete', advisory: { status: 'incomplete' }, failed, incomplete }
  }
  const records = read.data
  const expected = records.profile
  const outputs = new Map<string, string>()
  const runs = new Set<string>()
  for (const slot of ['a', 'b'] as const) {
    const parsed = checkout.safeParse(records[slot])
    if (!parsed.success) {
      incomplete.push(slot + ' invalid ' + (parsed.error.issues[0]?.path.join('.') || 'checkout'))
      continue
    }
    const record = parsed.data
    if (record.slot !== slot || runs.has(record.run)) incomplete.push(slot + ' checkout identity')
    runs.add(record.run)
    if (!record.cleanBefore || !record.cleanAfter || !record.networkBlocked) incomplete.push(slot + ' isolation or clean tree')
    const supplied = new Map(Object.entries(record.inputs))
    for (const [key, pin] of Object.entries(expected.inputs)) {
      if (supplied.get(key) !== pin) incomplete.push(slot + ' setup ' + key)
    }
    if (!invalidation(record.probe)) failed.push(slot + ' cache invalidation')
    for (const name of ['cold', 'warm'] as const) {
      const { stages, files } = record[name]
      const label = slot + ' ' + name + ' '
      const issues = inspect(OFFLINE, stages)
      failed.push(...issues.failed.map(id => label + id))
      incomplete.push(...issues.incomplete.map(issue => label + issue))
      for (const stage of stages) {
        if (stage.networkAttempts !== 0) incomplete.push(label + stage.id + ' network attempted or unobserved')
      }
      const hash = normalized(files, expected)
      if (hash === undefined) incomplete.push(label + 'build output invalid or missing')
      else outputs.set(slot + '.' + name, hash)
    }
    if (record.probe.networkAttempts !== 0) incomplete.push(slot + ' cache probe network attempted or unobserved')
  }
  if (new Set(outputs.values()).size > 1) failed.push('normalized build outputs differ')
  const offline = failed.length ? 'failed' : incomplete.length ? 'incomplete' : 'matched'
  const advisory = checkAdvisory(records.advisory, expected, now)
  const verdict = offline === 'failed' || advisory.status === 'failed' ? 'failed'
    : offline === 'matched' && advisory.status === 'passed' ? 'consistent' : 'incomplete'
  return { verdict, commit: expected.inputs.commit, comparedAt: Number.isFinite(now) ? new Date(now).toJSON() : null,
    offline, advisory, failed, incomplete,
    outputDigests: Object.fromEntries(outputs) }
}
