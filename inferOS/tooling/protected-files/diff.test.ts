import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { EXIT, runDiffCheck, type Range } from './diff.ts'
import { createFixture, type Fixture } from './fixture.ts'

const WORKFLOW = '.github/workflows/check.yml'
let fixture: Fixture
beforeEach(() => { fixture = createFixture() })
afterEach(() => fixture.remove())

function check(range: Partial<Range> = {}): { code: number; output: string } {
  const lines: string[] = []
  const code = runDiffCheck(fixture.root, { base: fixture.base, ...range }, (line) => lines.push(line))
  return { code, output: lines.join('\n') }
}

it('passes an ordinary change, committed or not', () => {
  fixture.put('inferOS/libs/a.ts', 'export const a = 2\n')
  fixture.put('inferOS/libs/new file.ts', 'export const b = 2\n')
  expect(check()).toMatchObject({ code: EXIT.clean, output: expect.stringContaining('in 2 files') })
  expect(check({ head: fixture.commit() }).code).toBe(EXIT.clean)
})

it('refuses the same protected edit in the working tree and in a commit', () => {
  fixture.put(WORKFLOW, 'name: weaker\n')
  const refused = { code: EXIT.violation, output: expect.stringContaining(`${WORKFLOW} protected-checks`) }
  expect(check()).toMatchObject(refused)
  expect(check({ head: fixture.commit() })).toMatchObject(refused)
})

it('refuses a new protected file that is not added yet', () => {
  fixture.put('.github/workflows/new.yml', 'name: new\n')
  expect(check().code).toBe(EXIT.violation)
})

it.each([
  ['deleting it', () => fixture.git('rm', '-q', WORKFLOW)],
  ['moving it away', () => fixture.git('mv', WORKFLOW, 'moved.yml')],
  ['making it executable', () => fixture.git('update-index', '--chmod=+x', WORKFLOW)],
])('refuses %s', (_, change) => {
  change()
  fixture.git('commit', '-q', '-m', 'change')
  expect(check({ head: 'HEAD' })).toMatchObject({ code: EXIT.violation, output: expect.stringContaining(WORKFLOW) })
})

it('refuses a new mutation opt-out', () => {
  fixture.put('inferOS/libs/a.ts', '// Stryker disable all\nexport const a = 1\n')
  expect(check()).toMatchObject({ code: EXIT.violation, output: expect.stringContaining('mutation-opt-out') })
})

it('ignores what only the base branch changed', () => {
  const start = fixture.git('rev-parse', '--abbrev-ref', 'HEAD')
  fixture.git('checkout', '-q', '-b', 'task')
  fixture.put('inferOS/libs/a.ts', 'export const a = 3\n')
  const head = fixture.commit()
  fixture.git('checkout', '-q', start)
  fixture.put(WORKFLOW, 'name: updated\n')
  expect(check({ base: fixture.commit(), head }).code).toBe(EXIT.clean)
})

it('passes an approved change but still lists it', () => {
  fixture.put(WORKFLOW, 'name: reviewed\n')
  expect(check({ approved: true })).toMatchObject({ code: EXIT.clean, output: expect.stringContaining(WORKFLOW) })
})

it.each([{ base: 'missing' }, { head: 'missing' }, { base: '--output=x' }])('is incomplete, not clean, for %o', (range) => {
  expect(check({ ...range, approved: true })).toMatchObject({ code: EXIT.incomplete, output: expect.stringContaining('incomplete') })
})

it.each([[[]], [['--base', '']], [['--base', 'HEAD', '--head', '']], [['--unknown']]])('the command exits with 2 for %j', (args) => {
  const { status } = spawnSync(process.execPath, [join(import.meta.dirname, 'cli.ts'), ...args], { cwd: fixture.root })
  expect(status).toBe(EXIT.incomplete)
})
