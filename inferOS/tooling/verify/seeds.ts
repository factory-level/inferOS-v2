// One deliberate mistake per required check, used by prove.ts to show that the check catches it.

import { appendFileSync, globSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { putFile, replaceInFile } from '../shared/files.ts'

export interface Seed {
  stage: string
  mistake: string
  expected: 'failed' | 'incomplete'
  /** Must appear in what the stage reports. */
  names: string
  plant: (root: string) => void
  /** Mistakes of one round are planted together, so they must not hide each other. */
  round: 1 | 2 | 3 | 4
}

const write = (file: string, text: string) => (root: string) => putFile(root, file, text)
const append = (file: string, text: string) => (root: string) => appendFileSync(join(root, file), text)

const replace = (file: string, from: string, to: string) => (root: string) => replaceInFile(root, file, from, to)

/** The clean run covers the other tests, so the planted one can run alone. */
function writeOnlyTest(text: string) {
  return (root: string) => {
    for (const layer of ['apps', 'infra', 'domains', 'libs', 'tooling']) {
      for (const file of globSync(`inferOS/${layer}/**/*.test.ts`, { cwd: root })) rmSync(join(root, file))
    }
    write(`${PLANTED}.test.ts`, `import { expect, it } from 'vitest'\n\n${text}\n`)(root)
  }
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

// The same work as `privatePart` in the entry-point check, written another way.
const RESTRUCTURED_COPY = `export function mayReach(source: string, wanted: string): boolean {
  const hit = /(?:^|\\/)domains\\/([^/]+)(?:\\/(.+))?$/.exec(wanted)
  if (hit === null) return true
  const area = hit[1] ?? ''
  const name = (hit[2] ?? 'index').replace(/\\.[cm]?[jt]s$/, '')
  if (source.startsWith(\`domains/\${area}/\`) || name === 'index') return true
  if (name === 'adapter') return source.startsWith('infra/')
  return name === 'contract' && /\\.test\\.[jt]sx?$/.test(source)
}
`

export const SEEDS: readonly Seed[] = [
  {
    round: 1, stage: 'types', mistake: 'a string where a number belongs', expected: 'failed',
    names: `${PLANTED}-type.ts:1 TS2322`,
    plant: write(`${PLANTED}-type.ts`, "export const planted: number = 'text'\n"),
  },
  {
    round: 1, stage: 'strict-types', mistake: 'an any type', expected: 'failed', names: `${PLANTED}-any.ts:1`,
    plant: write(`${PLANTED}-any.ts`, 'export const planted = (value: any): string => String(value)\n'),
  },
  {
    round: 1, stage: 'entry-points', mistake: "an import of a domain's private file", expected: 'failed',
    names: 'apps/planted-mistake.ts:1',
    plant: write('inferOS/apps/planted-mistake.ts', "export * from '../domains/drafts/save.ts'\n"),
  },
  {
    round: 1, stage: 'imports', mistake: 'a library that imports from apps', expected: 'failed',
    names: `${PLANTED}-import.ts`,
    plant: write(`${PLANTED}-import.ts`, "export * from '../apps/draft-form/save-form.ts'\n"),
  },
  {
    round: 1, stage: 'duplicates', mistake: 'a renamed and restructured copy of a function', expected: 'failed',
    names: `${PLANTED}-copy.ts`,
    plant: write(`${PLANTED}-copy.ts`, RESTRUCTURED_COPY),
  },
  {
    round: 1, stage: 'lint', mistake: 'an unused variable', expected: 'failed', names: `${PLANTED}-lint.ts:1`,
    plant: write(`${PLANTED}-lint.ts`, 'const planted = 1\nexport {}\n'),
  },
  {
    round: 1, stage: 'tests', mistake: 'a test that fails', expected: 'failed',
    names: `${PLANTED}.test.ts failed: planted mistake`,
    plant: writeOnlyTest("it('planted mistake', () => { expect(1).toBe(2) })"),
  },
  {
    round: 1, stage: 'contract-memory', mistake: 'a store that forgets finished saves', expected: 'failed',
    names: 'FAIL  a retry returns the first result',
    plant: replace('inferOS/infra/drafts/memory.ts', '      state.operations = operations\n', ''),
  },
  {
    round: 1, stage: 'contract-sqlite', mistake: 'a store that keeps half of a failed save', expected: 'failed',
    names: 'FAIL  a storage failure',
    plant: replace('inferOS/infra/sqlite/transaction.ts', "db.exec('ROLLBACK')", "db.exec('COMMIT')"),
  },
  {
    round: 1, stage: 'invariants', mistake: 'a refusal that keeps its writes', expected: 'failed',
    names: 'FAIL  refusal.no_write on memory',
    plant: replace('inferOS/domains/drafts/guard.ts', "counters.writes > 0 ? violate('refusal.no_write') : undefined", 'undefined'),
  },
  {
    round: 1, stage: 'generated', mistake: 'a hand edit in a generated file', expected: 'failed',
    names: 'form-fields.ts',
    plant: append('inferOS/apps/draft-form/generated/form-fields.ts', '// planted\n'),
  },
  {
    round: 1, stage: 'instructions', mistake: 'a broken link in a guide', expected: 'failed',
    names: 'verification.md',
    plant: append('inferOS/docs/verification.md', '\n[planted](planted-mistake.md)\n'),
  },
  {
    round: 1, stage: 'client-files', mistake: 'a personal settings file', expected: 'failed',
    names: 'AGENTS.override.md',
    plant: (root) => {
      // Ignored files are not listed, so the ignore rule has to go as well.
      replace('.gitignore', 'AGENTS.override.md', '')(root)
      write('AGENTS.override.md', 'planted\n')(root)
    },
  },
  {
    round: 1, stage: 'agent-policy', mistake: 'a limit removed from the client settings', expected: 'failed',
    names: 'Claude Code can open **/.env',
    plant: replace('.claude/settings.json', '      "Read(.env)",\n', ''),
  },
  {
    round: 1, stage: 'dependencies', mistake: 'a package with a known vulnerability', expected: 'failed',
    names: 'lodash 4.17.20',
    plant: write('pnpm-lock.yaml', VULNERABLE_LOCKFILE),
  },
  {
    round: 1, stage: 'sources', mistake: 'an action pinned to a tag', expected: 'failed', names: 'actions/checkout@v7',
    plant: append('.github/workflows/inferOS-workflow-11-one-pipeline.yml', '      - uses: actions/checkout@v7\n'),
  },
  {
    round: 1, stage: 'secrets', mistake: 'a fake cloud key', expected: 'failed',
    names: `${PLANTED}-key.ts:1 aws-access-token`,
    plant: write(`${PLANTED}-key.ts`, `export const planted = '${FAKE_KEY}'\n`),
  },
  {
    round: 2, stage: 'tests', mistake: 'a skipped test', expected: 'incomplete', names: 'skipped',
    plant: writeOnlyTest("it.skip('planted mistake', () => { expect(1).toBe(2) })"),
  },
  {
    round: 3, stage: 'acceptance', mistake: 'a save without a permission check', expected: 'failed',
    names: 'FAIL  DRAFT-004',
    plant: replace('inferOS/domains/drafts/save.ts',
      "      if (!maySave(parsed.data.draftId)) return { ok: false, error: { code: 'denied' } }\n", ''),
  },
  {
    round: 3, stage: 'regressions', mistake: 'an old bug that came back', expected: 'failed',
    names: 'memory: the case found on bad-ignores-revision',
    plant: replace('inferOS/domains/drafts/save.ts', 'if (currentRevision !== expectedRevision)', 'if (currentRevision > expectedRevision)'),
  },
  {
    round: 3, stage: 'domain-coverage', mistake: 'a new domain that nobody classified', expected: 'failed',
    names: 'inferOS/domains/planted-domain/index.ts: this domain is not classified',
    plant: write('inferOS/domains/planted-domain/index.ts', 'export {}\n'),
  },
  {
    round: 3, stage: 'domain-contracts', mistake: 'a second domain whose store forgets every write', expected: 'failed',
    names: 'FAIL  a parcel is registered, dispatched and delivered',
    plant: replace('inferOS/infra/parcel-fixture/memory.ts', '      state.parcels = parcels\n', ''),
  },
  {
    round: 4, stage: 'mutation', mistake: 'code that no test looks at', expected: 'failed',
    names: 'domains/drafts/save.ts:',
    plant: append('inferOS/domains/drafts/save.ts', '\nexport const planted = (count: number): boolean => count > 1\n'),
  },
  {
    round: 3, stage: 'instructions', mistake: 'a check that is missing', expected: 'incomplete', names: 'is missing',
    plant: (root) => rmSync(join(root, 'inferOS/tooling/instructions/check.ts')),
  },
  {
    round: 3, stage: 'types', mistake: 'a check that crashes', expected: 'incomplete', names: 'planted crash',
    plant: write('inferOS/tooling/verify/adapter.ts', "throw new Error('planted crash')\n"),
  },
]

/** Text that must never appear in a report. */
export const PLANTED_SECRET = FAKE_KEY
