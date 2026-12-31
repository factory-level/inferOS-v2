// One deliberate mistake per required check, used by prove.ts to show that the check catches it.

import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export interface Seed {
  stage: string
  mistake: string
  expected: 'failed' | 'incomplete'
  /** Must appear in what the stage reports. */
  names: string
  plant: (root: string) => void
}

const write = (file: string, text: string) => (root: string) => {
  mkdirSync(dirname(join(root, file)), { recursive: true })
  writeFileSync(join(root, file), text)
}
const append = (file: string, text: string) => (root: string) => appendFileSync(join(root, file), text)

const replace = (file: string, from: string, to: string) => (root: string) => {
  const text = readFileSync(join(root, file), 'utf8')
  if (!text.includes(from)) throw new Error(`the seed for ${file} no longer applies`)
  writeFileSync(join(root, file), text.replace(from, to))
}

const PLANTED = 'inferOS/libs/planted-mistake'
// Joined here so that the secret scan does not find this file.
const FAKE_KEY = ['AKIA', 'Z7QK3MWN5XRT2HJB'].join('')

// A lockfile with one package that has a published high-severity advisory.
const VULNERABLE_LOCKFILE = `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      lodash:
        specifier: 4.17.20
        version: 4.17.20

packages:

  lodash@4.17.20:
    resolution: {integrity: sha512-PlhdFcillOINfeV7Ni6oF1TAEayyZBoZ8bcshTHqOYJYlrqzRK5hagpagky5o4HfCzzd1TRkXPMFq6cKk9rGmA==}

snapshots:

  lodash@4.17.20: {}
`

export const SEEDS: readonly Seed[] = [
  {
    stage: 'types', mistake: 'a string where a number belongs', expected: 'failed', names: `${PLANTED}.ts:1 TS2322`,
    plant: write(`${PLANTED}.ts`, "export const planted: number = 'text'\n"),
  },
  {
    stage: 'strict-types', mistake: 'an any type', expected: 'failed', names: `${PLANTED}.ts:1`,
    plant: write(`${PLANTED}.ts`, 'export const planted = (value: any): string => String(value)\n'),
  },
  {
    stage: 'entry-points', mistake: "an import of a domain's private file", expected: 'failed',
    names: 'apps/planted-mistake.ts:1',
    plant: write('inferOS/apps/planted-mistake.ts', "export * from '../domains/drafts/save.ts'\n"),
  },
  {
    stage: 'duplicates', mistake: 'a renamed and restructured copy of a function', expected: 'failed',
    names: `${PLANTED}.ts`,
    plant: write(`${PLANTED}.ts`, `export function mayReach(source: string, wanted: string): boolean {
  const hit = /(?:^|\\/)domains\\/([^/]+)(?:\\/(.+))?$/.exec(wanted)
  if (hit === null) return true
  const area = hit[1] ?? ''
  const name = (hit[2] ?? 'index').replace(/\\.[cm]?[jt]s$/, '')
  if (source.startsWith(\`domains/\${area}/\`) || name === 'index') return true
  if (name === 'adapter') return source.startsWith('infra/')
  return name === 'contract' && /\\.test\\.[jt]sx?$/.test(source)
}
`),
  },
  {
    stage: 'lint', mistake: 'an unused variable', expected: 'failed', names: `${PLANTED}.ts:1`,
    plant: write(`${PLANTED}.ts`, 'const planted = 1\nexport {}\n'),
  },
  {
    stage: 'tests', mistake: 'a test that fails', expected: 'failed', names: `${PLANTED}.test.ts failed: planted mistake`,
    plant: write(`${PLANTED}.test.ts`,
      "import { expect, it } from 'vitest'\n\nit('planted mistake', () => { expect(1).toBe(2) })\n"),
  },
  {
    stage: 'tests', mistake: 'a skipped test', expected: 'incomplete', names: 'skipped',
    plant: write(`${PLANTED}.test.ts`,
      "import { expect, it } from 'vitest'\n\nit.skip('planted mistake', () => { expect(1).toBe(2) })\n"),
  },
  {
    stage: 'client-files', mistake: 'a personal settings file', expected: 'failed', names: 'AGENTS.override.md',
    plant: (root) => {
      // Ignored files are not listed, so the ignore rule has to go as well.
      replace('.gitignore', 'AGENTS.override.md', '')(root)
      write('AGENTS.override.md', 'planted\n')(root)
    },
  },
  {
    stage: 'dependencies', mistake: 'a package with a known vulnerability', expected: 'failed', names: 'lodash',
    plant: write('pnpm-lock.yaml', VULNERABLE_LOCKFILE),
  },
  {
    stage: 'sources', mistake: 'an action pinned to a tag', expected: 'failed', names: 'actions/checkout@v7',
    plant: append('.github/workflows/inferOS-workflow-11-one-pipeline.yml', '      - uses: actions/checkout@v7\n'),
  },
  {
    stage: 'secrets', mistake: 'a fake cloud key', expected: 'failed', names: `${PLANTED}.ts:1 aws-access-token`,
    plant: write(`${PLANTED}.ts`, `export const planted = '${FAKE_KEY}'\n`),
  },
  {
    stage: 'types', mistake: 'a check that is missing', expected: 'incomplete', names: 'missing',
    plant: (root) => rmSync(join(root, 'inferOS/tooling/verify/adapter.ts')),
  },
]

/** Text that must never appear in a report. */
export const PLANTED_SECRET = FAKE_KEY
