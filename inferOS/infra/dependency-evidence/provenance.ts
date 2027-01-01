/**
 * Verifies signed build provenance: an in-toto statement with a SLSA v1 predicate in a DSSE envelope.
 * It only verifies. The signing key belongs to the trusted builder and is never needed here.
 */
import { verify, type KeyObject } from 'node:crypto'
import { z } from 'zod'
import type { Finding } from '../../libs/dependency-evidence/sbom.ts'

/** The one builder that is trusted, and the public half of its key. */
export interface Builder {
  id: string
  publicKey: KeyObject
}

/** What was really received. `sbomSha256` is undefined when there is no list to compare. */
export interface Received {
  artifactSha256: string
  revision: string
  lockfileSha256: string
  sbomSha256: string | undefined
}

const PAYLOAD_TYPE = 'application/vnd.in-toto+json'
const envelope = z.object({
  payloadType: z.literal(PAYLOAD_TYPE),
  payload: z.base64(),
  signatures: z.array(z.object({ sig: z.base64() })),
})

const digest = z.record(z.string(), z.string())
const statement = z.object({
  _type: z.literal('https://in-toto.io/Statement/v1'),
  subject: z.array(z.object({ digest })),
  predicateType: z.literal('https://slsa.dev/provenance/v1'),
  predicate: z.object({
    buildDefinition: z.object({ resolvedDependencies: z.array(z.object({ uri: z.string(), digest })) }),
    runDetails: z.object({
      builder: z.object({ id: z.string() }),
      byproducts: z.array(z.object({ name: z.string(), digest })),
    }),
  }),
})

/** The exact bytes a DSSE signature covers. They include the type, so a signature cannot move to another kind of text. */
export const signedBytes = (type: string, payload: Buffer): Buffer =>
  Buffer.concat([Buffer.from(`DSSEv1 ${Buffer.byteLength(type)} ${type} ${payload.length} `), payload])

/** Every way in which the provenance does not vouch for what was received. Nothing unsigned is read. */
export function verifyProvenance(input: unknown, received: Received, builder: Builder): Finding[] {
  const signed = envelope.safeParse(input)
  if (!signed.success) return [finding('provenance-invalid', 'this is not a signed in-toto statement')]
  const payload = Buffer.from(signed.data.payload, 'base64')
  const bytes = signedBytes(PAYLOAD_TYPE, payload)
  if (!signed.data.signatures.some(({ sig }) => verify(null, bytes, builder.publicKey, Buffer.from(sig, 'base64')))) {
    return [finding('provenance-signature', 'the trusted builder did not sign it')]
  }
  const parsed = statement.safeParse(readJson(payload.toString('utf8')))
  if (!parsed.success) return [finding('provenance-invalid', 'the signed text is not SLSA v1 provenance')]

  const { subject, predicate: { buildDefinition: { resolvedDependencies }, runDetails } } = parsed.data
  const artifacts = subject.map((one) => one.digest.sha256)
  const commits = resolvedDependencies.filter(({ uri }) => uri.startsWith('git+')).map((one) => one.digest.gitCommit)
  const lockfiles = resolvedDependencies.filter(({ uri }) => uri === 'file:pnpm-lock.yaml').map((one) => one.digest.sha256)
  const lists = runDetails.byproducts.filter(({ name }) => name === 'sbom').map((one) => one.digest.sha256)
  return [
    ...runDetails.builder.id === builder.id ? [] : [finding('provenance-builder', 'another builder made it')],
    ...isOnly(artifacts, received.artifactSha256) ? [] : [finding('provenance-artifact', 'it vouches for other bytes')],
    ...isOnly(commits, received.revision) ? [] : [finding('provenance-source', 'it was built from another commit')],
    ...isOnly(lockfiles, received.lockfileSha256) ? [] : [finding('provenance-input', 'it was built with another lockfile')],
    ...received.sbomSha256 === undefined || isOnly(lists, received.sbomSha256) ? [] : [finding('provenance-sbom', 'it vouches for another bill of materials')],
  ]
}

const isOnly = (values: (string | undefined)[], expected: string): boolean => values.length === 1 && values[0] === expected

const finding = (rule: string, message: string): Finding => ({ rule, subject: 'provenance', message })

/** JSON from outside, or undefined when it is not JSON. */
export function readJson(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text)
    return value
  } catch {
    return undefined
  }
}
