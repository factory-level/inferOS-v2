/** Writes a software bill of materials in CycloneDX 1.6 and compares one with the build it claims to describe. */
import { z } from 'zod'
import type { PackageFacts, VendoredCode } from './delta.ts'
import type { ResolvedPackage } from './lockfile.ts'

/** One build: the bytes, what they were made from and what is inside. */
export interface BuildSubject {
  name: string
  artifactSha256: string
  revision: string
  lockfileSha256: string
  tree: ReadonlyMap<string, ResolvedPackage>
  facts: ReadonlyMap<string, PackageFacts>
  vendored: readonly VendoredCode[]
  /** Packages in the tree that a person agreed to leave out of the list, with the reason. */
  exclusions: readonly { id: string; reason: string }[]
}

export interface Finding {
  rule: string
  subject: string
  message: string
}

const hash = z.object({ alg: z.string(), content: z.string() })
const license = z.union([z.object({ expression: z.string() }), z.object({ license: z.object({ name: z.string() }) })])
const component = z.object({
  type: z.string(),
  'bom-ref': z.string(),
  name: z.string(),
  version: z.string(),
  purl: z.string().optional(),
  hashes: z.array(hash).default([]),
  licenses: z.array(license).default([]),
})
const schema = z.object({
  bomFormat: z.literal('CycloneDX'),
  specVersion: z.literal('1.6'),
  version: z.literal(1),
  metadata: z.object({
    component,
    properties: z.array(z.object({ name: z.string(), value: z.string() })),
  }),
  components: z.array(component),
  dependencies: z.array(z.object({ ref: z.string(), dependsOn: z.array(z.string()).default([]) })),
})

export type Sbom = z.infer<typeof schema>
type Component = z.infer<typeof component>

const ROOT = 'artifact'
const LOCKFILE = 'inferos:lockfile-sha256'
const EXCLUSION = 'inferos:exclusion'
const SCOPE = {
  name: 'inferos:scope',
  value: 'Production dependencies and vendored code. Development tools are covered by the lockfile digest only.',
}

/** Lists what is in the build. Packages are sorted, so the same build always gives the same text. */
export function createSbom({ name, artifactSha256, revision, lockfileSha256, tree, facts, vendored, exclusions }: BuildSubject): Sbom {
  const excluded = new Set(exclusions.map(({ id }) => id))
  const listed = [...tree].filter(([id]) => !excluded.has(id)).toSorted(([a], [b]) => a < b ? -1 : 1)
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    version: 1,
    metadata: {
      component: {
        type: 'application', 'bom-ref': ROOT, name, version: revision,
        hashes: [{ alg: 'SHA-256', content: artifactSha256 }], licenses: [],
      },
      properties: [
        { name: LOCKFILE, value: lockfileSha256 }, SCOPE,
        ...exclusions.map(({ id, reason }) => ({ name: EXCLUSION, value: `${id}: ${reason}` })),
      ],
    },
    components: [
      ...listed.map(([id, { integrity }]) => describePackage(id, integrity, facts.get(id))),
      ...vendored.map((code): Component => ({
        type: 'library', 'bom-ref': `vendored:${code.target}:${code.path}`, name: code.name, version: code.version,
        hashes: [{ alg: 'SHA-256', content: code.sha256 }], licenses: [describeLicense(code.license)],
      })),
    ],
    dependencies: listed.map(([id, { dependsOn }]) => ({
      ref: purlOf(id), dependsOn: dependsOn.filter((used) => !excluded.has(used)).map(purlOf),
    })),
  }
}

/** Every way in which `input` does not describe this build. The build is the truth, not the list. */
export function reconcileSbom(input: unknown, subject: BuildSubject): Finding[] {
  const parsed = schema.safeParse(input)
  if (!parsed.success) return [{ rule: 'sbom-invalid', subject: 'sbom', message: 'this is not a CycloneDX 1.6 list this check can read' }]
  const sbom = parsed.data
  const expected = createSbom(subject)
  const actual = new Map(sbom.components.map((entry) => [entry['bom-ref'], entry]))
  const wanted = new Map(expected.components.map((entry) => [entry['bom-ref'], entry]))
  const repeated = sbom.components.filter((entry, index) => sbom.components.findIndex((one) => one['bom-ref'] === entry['bom-ref']) !== index)

  return [
    ...compareHeader(sbom, expected),
    ...repeated.map((entry) => finding('sbom-duplicate', entry, 'it is listed more than once')),
    ...[...wanted].filter(([ref]) => !actual.has(ref)).map(([, entry]) => finding('sbom-missing', entry, 'the build contains it, but the list does not')),
    ...[...actual].filter(([ref]) => !wanted.has(ref)).map(([, entry]) => finding('sbom-extra', entry, 'the list has it, but the build does not')),
    ...[...wanted].flatMap(([ref, entry]) => {
      const claimed = actual.get(ref)
      // Missing installed facts are reported by the gate. There is no license to compare yet.
      const comparable = claimed && entry.licenses.length === 0 ? { ...claimed, licenses: [] } : claimed
      return comparable === undefined || contentOf(comparable, sbom) === contentOf(entry, expected)
        ? []
        : [finding('sbom-mismatch', entry, 'its version, bytes, license or dependencies differ from the build')]
    }),
  ]
}

function compareHeader(sbom: Sbom, expected: Sbom): Finding[] {
  const header = ({ metadata: { component: { name, version, hashes }, properties } }: Sbom) => {
    const values = (name: string) => JSON.stringify(properties.filter((one) => one.name === name).map(({ value }) => value).toSorted())
    return { artifact: JSON.stringify([name, hashes]), revision: version, lockfile: values(LOCKFILE), exclusions: values(EXCLUSION) }
  }
  const [claimed, real] = [header(sbom), header(expected)]
  return [
    { rule: 'sbom-artifact', subject: 'artifact', same: claimed.artifact === real.artifact, message: 'the list was made for other bytes' },
    { rule: 'sbom-revision', subject: 'revision', same: claimed.revision === real.revision, message: 'the list was made from another commit' },
    { rule: 'sbom-input', subject: 'lockfile', same: claimed.lockfile === real.lockfile, message: 'the list was made from another lockfile' },
    { rule: 'sbom-exclusions', subject: 'exclusions', same: claimed.exclusions === real.exclusions, message: 'what it leaves out is not what was reviewed' },
  ].filter(({ same }) => !same).map(({ rule, subject, message }) => ({ rule, subject, message }))
}

const contentOf = (entry: Component, { dependencies }: Sbom): string => JSON.stringify([
  entry.name, entry.version, entry.purl, entry.hashes, entry.licenses,
  dependencies.filter(({ ref }) => ref === entry['bom-ref']).flatMap(({ dependsOn }) => dependsOn).toSorted(),
])

const finding = (rule: string, entry: Component, message: string): Finding => ({
  rule, message, subject: entry['bom-ref'].startsWith('vendored:') ? entry['bom-ref'].replace(/^vendored:[^:]+:/, '') : `${entry.name}@${entry.version}`,
})

function describePackage(id: string, integrity: string | undefined, facts: PackageFacts | undefined): Component {
  const at = id.lastIndexOf('@')
  const purl = purlOf(id)
  return {
    type: 'library', 'bom-ref': purl, name: id.slice(0, at), version: id.slice(at + 1), purl,
    hashes: integrity?.startsWith('sha512-') ? [{ alg: 'SHA-512', content: toHex(integrity.slice('sha512-'.length)) }] : [],
    licenses: facts === undefined ? [] : [describeLicense(facts.license)],
  }
}

/** An SPDX name or expression as such, and anything else, such as `SEE LICENSE IN …`, as plain text. */
const describeLicense = (text: string): z.infer<typeof license> =>
  /^[\w.+-]+$|[\w.+)-] (?:AND|OR|WITH) [\w.+(-]/.test(text) ? { expression: text } : { license: { name: text } }

const purlOf = (id: string): string => `pkg:npm/${id.replace(/^@/, '%40')}`

const toHex = (base64: string): string =>
  Array.from(atob(base64), (character) => character.charCodeAt(0).toString(16).padStart(2, '0')).join('')
