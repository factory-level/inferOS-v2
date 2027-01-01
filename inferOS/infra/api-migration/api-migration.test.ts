import { rmSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createProject, golden, type Files } from './fixtures/project.ts'
import { applyPlan, planMigration } from './migrate.ts'
import { loadRecords, parseRecord } from './record.ts'
import { findRetiredUses } from './retired-uses.ts'

// Some cases type-check a project several times, which passes 5 seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 })

const record = loadRecords().find(({ legacy }) => legacy.file === 'libs/money-fixture/format-price.ts')
if (record === undefined) throw new Error('the fixture record is missing')

const LEGACY = 'libs/money-fixture/format-price.ts'
const projects: ReturnType<typeof createProject>[] = []
afterEach(() => projects.splice(0).forEach((project) => project.remove()))

function project(files: Files) {
  const created = createProject(files)
  projects.push(created)
  return created
}

/** The legacy API and one caller. */
const withCaller = (caller: string, more: Files = {}) =>
  project({ [LEGACY]: golden('before')[LEGACY] ?? '', 'apps/caller.ts': caller, ...more })

const IMPORT = "import { formatPrice } from '../libs/money-fixture/format-price.ts'\n"

describe('the golden project', () => {
  it('migrates to exactly the expected files', () => {
    const { root, read } = project(golden('before'))
    const plan = planMigration(root, record)
    expect(plan.blockers).toEqual([])
    applyPlan(root, plan)
    expect(read()).toEqual(golden('after'))
  })

  it('is left alone by a dry run that lists each file', () => {
    const { root, read } = project(golden('before'))
    const plan = planMigration(root, record)
    expect(read()).toEqual(golden('before'))
    expect(plan.changes.map(({ file }) => file)).toEqual([
      'apps/receipt-fixture/aliased.ts', 'apps/receipt-fixture/direct.ts', 'apps/receipt-fixture/name-taken.ts',
      'apps/receipt-fixture/namespaced.ts', 'apps/receipt-fixture/reexported.ts', 'apps/receipt-fixture/shadowed.ts',
      'libs/money-fixture/all.ts', 'libs/money-fixture/index.ts',
    ])
    expect(plan.removals.map(({ file }) => file)).toEqual([LEGACY, 'libs/money-fixture/format-price.example.md'])
  })

  it('names what a person should look at: old names in text, and modules that publish a new name', () => {
    const plan = planMigration(project(golden('before')).root, record)
    expect(plan.notes.map(({ file, line, rule }) => `${file}:${line} ${rule}`)).toEqual([
      'apps/receipt-fixture/direct.ts:3 old-name-in-text',
      'apps/receipt-fixture/direct.ts:8 old-name-in-text',
      'apps/receipt-fixture/reexported.ts:3 public-name',
      'libs/money-fixture/all.ts:1 public-name',
      'libs/money-fixture/index.ts:1 public-name',
      'libs/money-fixture/index.ts:2 public-name',
    ])
  })

  it('changes nothing the second time', () => {
    const { root } = project(golden('after'))
    expect(planMigration(root, record)).toMatchObject({ changes: [], removals: [], blockers: [] })
  })

  it('finds no caller left when only the old file comes back', () => {
    const { root } = project({ ...golden('after'), [LEGACY]: golden('before')[LEGACY] ?? '' })
    expect(planMigration(root, record)).toMatchObject({ changes: [], removals: [{ file: LEGACY }], blockers: [] })
  })

  it('prints the same before and after', () => {
    const { root, run } = project(golden('before'))
    const before = run('apps/receipt-fixture/main.ts')
    applyPlan(root, planMigration(root, record))
    expect(run('apps/receipt-fixture/main.ts')).toBe(before)
    expect(before).toContain('EUR 12.50')
  })
})

describe('imports and exports it has to take apart', () => {
  const OTHERS = `${golden('before')[LEGACY]}export const FREE = 'free'\n`

  it('leaves the other names of a shared import where they are', () => {
    const { root, read } = withCaller(
      "import { formatPrice, FREE } from '../libs/money-fixture/format-price.ts'\nexport const line = FREE + formatPrice(1)\n",
      { [LEGACY]: OTHERS })
    const plan = planMigration(root, record)
    // The file still has another export, so a person has to move that before the file can go.
    expect(plan.blockers.map(({ rule, file }) => `${file} ${rule}`)).toEqual([`${LEGACY} other-exports`])
    expect(read()['apps/caller.ts']).toContain('formatPrice(1)')
  })

  it('drops an old export when the replacement is already exported beside it', () => {
    const { root, read } = withCaller("import { formatPrice } from './barrel.ts'\nexport const line = formatPrice(1)\n", {
      'apps/barrel.ts': "export { formatMoney } from '../libs/money-fixture/format-money.ts'\nexport { formatPrice } from '../libs/money-fixture/format-price.ts'\n",
    })
    const plan = planMigration(root, record)
    expect(plan.blockers).toEqual([])
    applyPlan(root, plan)
    expect(read()).toEqual({
      'apps/barrel.ts': "export { formatMoney } from '../libs/money-fixture/format-money.ts'\n",
      'apps/caller.ts': "import { formatMoney } from './barrel.ts'\nexport const line = formatMoney({ cents: 1 })\n",
    })
  })

  it('keeps the other names when it drops one from a list', () => {
    const { root, read } = withCaller(`${IMPORT}import { formatMoney } from '../libs/money-fixture/format-money.ts'\nconst a = 1\nexport { formatMoney, formatPrice, a }\n`)
    const plan = planMigration(root, record)
    expect(plan.blockers).toEqual([])
    applyPlan(root, plan)
    expect(read()['apps/caller.ts']).toContain('export { formatMoney, a }')
  })
})

describe('less common ways to import and call', () => {
  const migrate = (caller: string, more: Files = {}): Files => {
    const { root, read } = withCaller(caller, more)
    const plan = planMigration(root, record)
    expect(plan.blockers).toEqual([])
    applyPlan(root, plan)
    return read()
  }

  it('follows a default export to its caller', () => {
    expect(migrate("import price from './barrel.ts'\nexport const line = price(1)\n", {
      'apps/barrel.ts': "export { formatPrice as default } from '../libs/money-fixture/format-price.ts'\n",
    })).toEqual({
      'apps/barrel.ts': "export { formatMoney as default } from '../libs/money-fixture/format-money.ts'\n",
      'apps/caller.ts': "import price from './barrel.ts'\nexport const line = price({ cents: 1 })\n",
    })
  })

  it('follows the name through two re-exporting modules', () => {
    expect(migrate("import { formatPrice as f } from './outer.ts'\nexport const line = f(1)\n", {
      'apps/inner.ts': "export { formatPrice } from '../libs/money-fixture/format-price.ts'\n",
      'apps/outer.ts': "export * from './inner.ts'\n",
    })).toMatchObject({
      'apps/outer.ts': "export * from './inner.ts'\n",
      'apps/caller.ts': "import { formatMoney as f } from './outer.ts'\nexport const line = f({ cents: 1 })\n",
    })
  })

  it('keeps line breaks, trailing commas and comments', () => {
    expect(migrate(`${IMPORT}export const line = formatPrice(\r\n  1, // one\r\n  'EUR', // euros\r\n)\r\n`)['apps/caller.ts'])
      .toBe(`${IMPORT.replaceAll('Price', 'Money').replace('format-price', 'format-money')}export const line = formatMoney(\r\n  { cents: 1, // one\r\n  currency: 'EUR' }, // euros\r\n)\r\n`)
  })
})

describe('references it will not guess about', () => {
  const LEGACY_PATH = "'../libs/money-fixture/format-price.ts'"
  it.each([
    ['passed as a value', `${IMPORT}export const show: (cents: number) => string = formatPrice\n`, 2],
    ['put in an object', `${IMPORT}export const tools = { formatPrice }\n`, 2],
    ['called with spread arguments', `${IMPORT}const args: [number, string] = [1, 'EUR']\nexport const line = formatPrice(...args)\n`, 3],
    ['used as a type', `${IMPORT}export type Format = typeof formatPrice\n`, 2],
    ['imported only as a type', `import type { formatPrice } from ${LEGACY_PATH}\nexport type Format = typeof formatPrice\n`, 1],
    ['read by a string key', `import * as money from ${LEGACY_PATH}\nexport const line = money['formatPrice'](1)\n`, 2],
    ['unpacked from a namespace', `import * as money from ${LEGACY_PATH}\nconst { formatPrice } = money\nexport const line = formatPrice(1)\n`, 2],
    ['loaded while running', `const { formatPrice } = await import(${LEGACY_PATH})\nexport const line = formatPrice(1)\n`, 1],
    ['named in an import type', `export type Format = typeof import(${LEGACY_PATH})\n`, 1],
    ['passed on as a namespace', `import * as money from ${LEGACY_PATH}\nexport { money }\n`, 2],
    ['exported as a namespace', `export * as money from ${LEGACY_PATH}\n`, 1],
  ])('%s', (_name, caller, line) => {
    const { root, read } = withCaller(caller)
    const before = read()
    const plan = planMigration(root, record)
    expect(plan.blockers).toContainEqual(expect.objectContaining({ file: 'apps/caller.ts', line, rule: 'ambiguous' }))
    expect(() => applyPlan(root, plan)).toThrow('blocked')
    expect(read()).toEqual(before)
  })

  it('a module that already gives the new name to something else', () => {
    const { root } = withCaller("export * from './barrel.ts'\n", {
      'apps/barrel.ts': `export { formatPrice } from ${LEGACY_PATH}\nexport const formatMoney = 1\n`,
    })
    expect(planMigration(root, record).blockers.map(({ file, rule }) => `${file} ${rule}`)).toContain('apps/barrel.ts name-conflict')
  })

  it('a source file that is not type-checked', () => {
    const { root } = withCaller('export {}\n', { 'scripts/old.js': 'formatPrice(1)\n' })
    expect(planMigration(root, record).blockers.map(({ file, rule }) => `${file} ${rule}`)).toEqual(['scripts/old.js not-type-checked'])
  })

  it('a caller outside the project, such as upstream code', () => {
    const { root } = project({
      'fork/tsconfig.json': '{ "extends": "../tsconfig.json", "include": [".", "../packages"] }',
      [`fork/${LEGACY}`]: golden('before')[LEGACY] ?? '',
      'fork/libs/money-fixture/format-money.ts': 'export const formatMoney = ({ cents }: { cents: number }): string => String(cents)\n',
      'packages/upstream.ts': "import { formatPrice } from '../fork/libs/money-fixture/format-price.ts'\nexport const line = formatPrice(1)\n",
    })
    expect(planMigration(join(root, 'fork'), record)).toMatchObject({
      changes: [], blockers: [{ file: '../packages/upstream.ts', rule: 'outside-project' }],
    })
  })

  it('validates the edited program when the project folder is relative', () => {
    const { root, read } = withCaller(`${IMPORT}export const line = formatPrice(1, 'EUR')\n`)
    const swapped = { ...record, replacement: { ...record.replacement, parameters: ['currency', 'cents'] } }
    const before = read()
    const plan = planMigration(relative(process.cwd(), root), swapped)
    expect(plan.blockers).toContainEqual(expect.objectContaining({ file: 'apps/caller.ts', rule: 'type-error' }))
    expect(() => applyPlan(root, plan)).toThrow('blocked')
    expect(read()).toEqual(before)
  })

  it('a migration whose result does not type-check', () => {
    const swapped = { ...record, replacement: { ...record.replacement, parameters: ['currency', 'cents'] } }
    const { root } = withCaller(`${IMPORT}export const line = formatPrice(1, 'EUR')\n`)
    expect(planMigration(root, swapped).blockers.map(({ rule }) => rule)).toContain('type-error')
  })
})

describe('when it cannot reach a verdict', () => {
  it('says that the code did not type-check to begin with', () => {
    const { root } = withCaller("export const wrong: number = 'text'\n")
    expect(() => planMigration(root, record)).toThrow('apps/caller.ts:1 TS2322')
  })

  it('says that the replacement is missing', () => {
    const { root } = withCaller('export {}\n')
    rmSync(join(root, 'libs/money-fixture/format-money.ts'))
    expect(() => planMigration(root, record)).toThrow('formatMoney')
    expect(() => findRetiredUses(root, [record])).toThrow('formatMoney')
  })

  it('refuses a record that reaches outside the project', () => {
    const upstream = { ...record, legacy: { file: '../packages/workshop-shared/src/api.ts', name: 'anything' } }
    expect(() => parseRecord(JSON.stringify(upstream))).toThrow('need human review')
  })

  it('refuses to check nothing', () => {
    expect(() => findRetiredUses(project(golden('after')).root, [])).toThrow('no retired API')
  })
})

describe('new uses of the retired API', () => {
  const HINT = 'formatPrice was retired: call formatMoney({ cents, currency }) from libs/money-fixture/format-money.ts'
  const useIn = (caller: string) =>
    findRetiredUses(project({ ...golden('after'), 'apps/caller.ts': caller }).root, [record])

  it('has none after the migration', () => {
    expect(findRetiredUses(project(golden('after')).root, [record])).toEqual([])
  })

  it.each([
    ['the old file', `${IMPORT}export const line = formatPrice(1, 'EUR')\n`, 1],
    ['the old file without its extension', "export * from '../libs/money-fixture/format-price'\n", 1],
    ['the old file while running', "export const load = () => import('../libs/money-fixture/format-price.ts')\n", 1],
    ['the old name from a module that published it', "import { formatPrice as f } from '../libs/money-fixture/index.ts'\nexport const line = f(1)\n", 1],
    ['the old name through a namespace', "import * as money from '../libs/money-fixture/index.ts'\nexport const line = money.formatPrice(1)\n", 2],
  ])('points %s at the replacement', (_name, caller, line) => {
    expect(useIn(caller)).toEqual([{ file: 'apps/caller.ts', line, rule: 'retired-api', message: HINT }])
  })

  it('reports the old file and the stale example when they come back', () => {
    const { root } = project({ ...golden('after'), [LEGACY]: 'export {}\n', 'libs/money-fixture/format-price.example.md': 'x\n' })
    expect(findRetiredUses(root, [record]).map(({ file, rule }) => `${file} ${rule}`))
      .toEqual([`${LEGACY} retired-file`, 'libs/money-fixture/format-price.example.md retired-file'])
  })

  it('accepts the supported call', () => {
    expect(useIn("import { formatMoney } from '../libs/money-fixture/format-money.ts'\nexport const line = formatMoney({ cents: 1 })\n")).toEqual([])
  })
})

describe('the whole plan is reviewed before the first write', () => {
  const second = {
    ...record,
    legacy: { file: 'libs/convert.ts', name: 'convert' },
    alsoRemove: [],
  }
  const both = (use: string) => withCaller(
    `${IMPORT}import { convert as other } from '../libs/convert.ts'\nexport const output = [formatPrice(10), ${use}]\n`,
    { 'libs/convert.ts': 'export const convert = (cents: number) => String(cents)\n' },
  )

  it('merges the edits of two records in a single caller', () => {
    const { root, read } = both('other(20)')
    const plan = planMigration(root, record, second)
    expect(plan.blockers).toEqual([])
    expect(plan.changes).toHaveLength(1)
    applyPlan(root, plan)
    expect(read()).toEqual({
      'apps/caller.ts': "import { formatMoney } from '../libs/money-fixture/format-money.ts'\n" +
        "import { formatMoney as other } from '../libs/money-fixture/format-money.ts'\n" +
        'export const output = [formatMoney({ cents: 10 }), other({ cents: 20 })]\n',
    })
    expect(planMigration(root, record, second)).toMatchObject({ changes: [], removals: [], blockers: [] })
  })

  it('leaves the first migration untouched if the second one is ambiguous', () => {
    const { root, read } = both('other')
    const before = read()
    const plan = planMigration(root, record, second)
    expect(plan.blockers).toContainEqual(expect.objectContaining({ file: 'apps/caller.ts', rule: 'ambiguous' }))
    expect(() => applyPlan(root, plan)).toThrow('blocked')
    expect(read()).toEqual(before)
  })

  it.each([LEGACY, 'libs/money-fixture/format-price.example.md', 'apps/receipt-fixture/direct.ts'])(
    'preserves every file if %s changes after planning', (file) => {
      const { root, put, read } = project(golden('before'))
      const plan = planMigration(root, record)
      put(file, 'changed since the dry run\n')
      const changed = read()
      expect(() => applyPlan(root, plan)).toThrow(`${file} changed since the plan was made`)
      expect(read()).toEqual(changed)
    },
  )

  it('does not delete a file newly created at an old example path', () => {
    const { root, read } = project({ ...golden('after'), 'libs/money-fixture/format-price.example.md': 'new notes' })
    const before = read()
    const plan = planMigration(root, record)
    expect(plan).toMatchObject({ removals: [], blockers: [{ rule: 'retired-file' }] })
    expect(() => applyPlan(root, plan)).toThrow('blocked')
    expect(read()).toEqual(before)
  })
})

it('preserves comments within imports, re-exports and star exports', () => {
  const { root, read } = withCaller(
    "import { formatPrice /* keep */ as show } from '../libs/money-fixture/format-price.ts'\nexport const line = show(1)\n",
    {
      'apps/reexport.ts': "export { formatPrice /* rename */ as price } from '../libs/money-fixture/format-price.ts'\n",
      'apps/star.ts': "export /* before */ * /* after */ from '../libs/money-fixture/format-price.ts'\n",
      'apps/duplicate.ts': "export { formatMoney } from '../libs/money-fixture/format-money.ts'\n" +
        "export { formatPrice /* remember */ } from '../libs/money-fixture/format-price.ts'\n",
    },
  )
  applyPlan(root, planMigration(root, record))
  const files = read()
  expect(files['apps/caller.ts']).toContain('formatMoney /* keep */ as show')
  expect(files['apps/reexport.ts']).toContain('formatMoney /* rename */ as price')
  expect(files['apps/star.ts']).toContain('export /* before */ { formatMoney } /* after */ from')
  expect(files['apps/duplicate.ts']).toContain('/* remember */')
})

describe('the post-migration diagnostic', () => {
  it.each([
    "import { price } from '../libs/money-fixture/index.ts'\nexport const text = price(1)",
    "import { price as show } from '../libs/money-fixture/index.ts'\nexport const text = show(1, 'EUR')",
    "import * as money from '../libs/money-fixture/index.ts'\nexport const text = money.price(1)",
    "import { formatMoney } from '../libs/money-fixture/index.ts'\nconst show = formatMoney; export const text = show(1)",
  ])('identifies the old signature behind a retained alias in %s', (source) => {
    const { root } = project({ ...golden('after'), 'apps/stale.ts': source })
    expect(findRetiredUses(root, [record])).toEqual([{
      file: 'apps/stale.ts', line: 2, rule: 'retired-api', message: expect.stringContaining('call formatMoney({ cents, currency })'),
    }])
  })

  it('leaves a valid alias call and an unrelated function alone', () => {
    const { root } = project({
      ...golden('after'),
      'apps/current.ts': "import { price } from '../libs/money-fixture/index.ts'\n" +
        "const show = (price: (n: number) => string) => price(1)\nexport const labels = [price({ cents: 10 }), show(String)]\n",
    })
    expect(findRetiredUses(root, [record])).toEqual([])
  })

  it('reports a retired path outside the build and ignores quoted examples there', () => {
    const { root } = project({
      ...golden('after'),
      'scripts/old.js': "// formatPrice(1)\nconst name = 'formatPrice'\nimport * as money from '../libs/money-fixture/format-price.js'\n",
    })
    expect(findRetiredUses(root, [record])).toEqual([{
      file: 'scripts/old.js', line: 3, rule: 'not-type-checked', message: expect.stringContaining('call formatMoney'),
    }])
  })
})

it('reports the retired property even when a namespace is indexed by a literal', () => {
  const { root } = project({
    ...golden('after'),
    'apps/stale.ts': "import * as money from '../libs/money-fixture/index.ts'\nexport const text = money['formatPrice'](1)\n",
  })
  expect(findRetiredUses(root, [record])).toMatchObject([{ file: 'apps/stale.ts', line: 2, rule: 'retired-api' }])
})

it('does not claim a clean check if the caller cannot be parsed', () => {
  const { root } = project({ ...golden('after'), 'apps/broken.ts': "export const broken = \n" })
  expect(() => findRetiredUses(root, [record])).toThrow('apps/broken.ts')
})

it('requires generated callers to be regenerated', () => {
  const { root, read } = withCaller('export {}\n', {
    'apps/generated/receipt.ts': "import { formatPrice } from '../../libs/money-fixture/format-price.ts'\nexport const line = formatPrice(10)\n",
  })
  const before = read()
  const plan = planMigration(root, record)
  expect(plan.blockers).toMatchObject([{ file: 'apps/generated/receipt.ts', rule: 'generated-file' }])
  expect(() => applyPlan(root, plan)).toThrow('blocked')
  expect(read()).toEqual(before)
})

it('refuses to delete code as if it were an obsolete example', () => {
  expect(() => parseRecord(JSON.stringify({ ...record, alsoRemove: ['apps/another.ts'] }))).toThrow('Markdown example')
})
