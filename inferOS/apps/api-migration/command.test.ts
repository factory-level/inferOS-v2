import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { createProject, golden, type Files } from '../../infra/api-migration/fixtures/project.ts'
import { runCommand } from './command.ts'

// Each case type-checks a whole project several times, which passes 5 seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 })

const projects: ReturnType<typeof createProject>[] = []
afterEach(() => projects.splice(0).forEach((project) => project.remove()))

function start(files: Files) {
  const project = createProject(files)
  projects.push(project)
  return {
    ...project,
    /** Runs one command on the project and returns its exit code and output. */
    command: (...args: string[]) => {
      const lines: string[] = []
      const code = runCommand([...args, '--project', project.root], (line) => lines.push(line))
      return { code, output: lines.join('\n') }
    },
  }
}

it('plans, applies, and then has nothing left to do', () => {
  const { command, read } = start(golden('before'))
  const plan = command('plan')
  expect(plan.code).toBe(0)
  expect(plan.output).toContain('would change apps/receipt-fixture/direct.ts, lines 1, 6, 7')
  expect(plan.output).toContain('would delete libs/money-fixture/format-price.ts')
  expect(plan.output).toContain('judge: apps/receipt-fixture/direct.ts:3 old-name-in-text')
  expect(plan.output).toContain('8 to change, 2 to delete, 0 blocking')
  expect(read()).toEqual(golden('before'))

  expect(command('check').code).toBe(1)
  expect(command('apply')).toMatchObject({ code: 0, output: expect.stringContaining('8 changed, 2 deleted') })
  expect(read()).toEqual(golden('after'))
  expect(command('apply').output).toContain('0 changed, 0 deleted')
  expect(command('check').code).toBe(0)
})

it('exits 1, names the place and writes nothing when a reference is ambiguous', () => {
  const files = { ...golden('before'), 'apps/value.ts': "import { price } from '../libs/money-fixture/index.ts'\nexport const show = price\n" }
  const { command, read } = start(files)
  for (const name of ['plan', 'apply']) {
    const { code, output } = command(name)
    expect(code).toBe(1)
    expect(output).toContain('blocks: apps/value.ts:2 ambiguous')
  }
  expect(read()).toEqual(files)
})

it('exits 1 and names the replacement when the old call comes back', () => {
  const { command } = start({
    ...golden('after'), 'apps/old.ts': "import { formatPrice } from '../libs/money-fixture/format-price.ts'\nexport const line = formatPrice(1)\n",
  })
  const { code, output } = command('check')
  expect(code).toBe(1)
  expect(output).toContain('apps/old.ts:1 retired-api: formatPrice was retired: call formatMoney({ cents, currency })')
})

it('exits 2 when it cannot reach a verdict', () => {
  const { command } = start({ ...golden('before'), 'apps/wrong.ts': "export const wrong: number = 'text'\n" })
  expect(command('plan')).toMatchObject({ code: 2, output: expect.stringContaining('incomplete') })
  expect(command('destroy')).toMatchObject({ code: 2, output: expect.stringContaining('usage') })
  expect(command('plan', '--force')).toMatchObject({ code: 2 })
})

// The command is otherwise run by hand, so this is what stops a retired call from coming back unnoticed.
it('finds no retired API in the fork itself', () => {
  const lines: string[] = []
  const code = runCommand(['check', '--project', join(import.meta.dirname, '../..')], (line) => lines.push(line))
  expect({ code, output: lines.join('\n') }).toMatchObject({ code: 0, output: expect.stringContaining(' 0 use(s)') })
}, 120_000)
