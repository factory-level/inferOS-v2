// Made-up packages for the tests and the demo. None of them exists on npm.
import type { PackageFacts, VendoredCode } from './delta.ts'

export const TEXT = '@example/text@1.0.0'
export const GEO = '@example/geo-distance@1.0.0'
export const MATH = '@example/math@2.0.0'
const TOOL = '@example/tool@3.0.0'

/** A well-formed SHA-512 integrity. The letter only tells one fixture from another. */
export const integrity = (letter: string): string => `sha512-${letter.repeat(85)}A==`

const INTEGRITY = new Map([[TEXT, integrity('T')], [GEO, integrity('G')], [MATH, integrity('M')], [TOOL, integrity('O')]])

const packageBlock = (...ids: string[]) =>
  ids.map((id) => `  '${id}':\n    resolution: {integrity: ${INTEGRITY.get(id) ?? ''}}\n    engines: {node: ^22.18.0 || >=24.11.0, npm: '>=9'}\n`).join('\n')

const lockfile = (appDependencies: string, packages: string, snapshots: string) => `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true

importers:

  app:
    dependencies:
      '@example/shared':
        specifier: workspace:*
        version: link:../shared
${appDependencies}    devDependencies:
      '@example/tool':
        specifier: 3.0.0
        version: 3.0.0(@example/text@1.0.0)

  shared:
    dependencies:
      '@example/text':
        specifier: ^1.0.0
        version: 1.0.0

packages:

${packages}
snapshots:

  '${TEXT}': {}

  '${TOOL}(@example/text@1.0.0)':
    dependencies:
      '@example/text': 1.0.0
    transitivePeerDependencies:
      - supports-color
${snapshots}`

/** The reviewed base: one shared library. */
export const BEFORE = lockfile('', packageBlock(TEXT, TOOL), '')

/** The candidate adds a distance helper, which brings a second package along. */
export const AFTER = lockfile(
  `      '@example/geo-distance':
        specifier: 1.0.0
        version: 1.0.0
`,
  packageBlock(GEO, MATH, TEXT, TOOL),
  `
  '${GEO}':
    dependencies:
      '@example/math': 2.0.0

  '${MATH}': {}
`,
)

export const FACTS: ReadonlyMap<string, PackageFacts> = new Map(
  [TEXT, GEO, MATH, TOOL].map((id) => [id, { license: 'MIT', installScript: false }]),
)

/** Third-party code copied into a shipped file, which no lockfile shows. */
export const VENDORED: VendoredCode = {
  path: 'app/vendor/geo-distance.js', target: 'gadget-client', name: '@example/geo-distance', version: '1.0.0', license: 'MIT',
  sha256: 'c'.repeat(64),
}
