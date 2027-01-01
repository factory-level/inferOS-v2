// node inferOS/apps/screen-performance/cli.ts <command>
//   bundle [--fault <name>] [--out <new folder>]   sizes of the optimized draft page
//   folder --dist <folder>                         sizes of any Vite build, such as the Workshop's. No budget
//   demo                                           a page that is too large, then the corrected one
// Exits 0 when the budget is kept, 1 when it is not and 2 when there is no verdict. See docs/performance.md.
// The browser part needs Playwright, so it has its own command there.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { parseArgs } from 'node:util'

const COMMAND = 'node inferOS/apps/screen-performance/cli.ts'
const EXIT = { passed: 0, failed: 1, inconclusive: 2 } as const

async function main(): Promise<number> {
  // Inside the error boundary: a missing package means no verdict.
  const { z } = await import('zod')
  const { judge, formatJudgement } = await import('../../libs/performance-budget/index.ts')
  const { bundleBudget: budget } = await import('./budgets.ts')
  const { measureBundle, weighPage, PAGE_FAULTS } = await import('./bundle.ts')
  const { values, positionals: [command, ...extra] } = parseArgs({
    allowPositionals: true, options: { fault: { type: 'string' }, out: { type: 'string' }, dist: { type: 'string' } },
  })
  if (extra.length > 0) throw new Error('give one command')
  if ((values.dist !== undefined) !== (command === 'folder')) throw new Error('folder needs --dist, and no other command takes it')

  if (command === 'folder' && values.dist !== undefined) {
    const { dist } = values
    const files = new Map(readdirSync(dist, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => {
      const path = join(entry.parentPath, entry.name)
      return [relative(dist, path).replaceAll(sep, '/'), readFileSync(path, 'utf8')]
    }))
    for (const { operation, metrics } of weighPage({ html: files.get('index.html') ?? '', files })) {
      console.log(operation, JSON.stringify(Object.fromEntries(Object.entries(metrics).map(([key, [value]]) => [key, value?.[0]]))))
    }
    console.log('Measured sizes only. No limit was agreed, so there is no verdict.')
    return EXIT.inconclusive
  }

  if (command === 'bundle') {
    const fault = z.enum(PAGE_FAULTS).optional().parse(values.fault)
    const run = await measureBundle({ ...(fault && { fault }), trigger: 'bundle', command: `${COMMAND} bundle${fault ? ` --fault ${fault}` : ''}` })
    if (values.out !== undefined) {
      // Fails if it exists: a record that was reviewed is never replaced.
      mkdirSync(values.out)
      writeFileSync(join(values.out, 'run.json'), `${JSON.stringify(run, undefined, 2)}\n`)
    }
    const judgement = judge({ budget, candidate: run, baseline: undefined, scope: 'counts' })
    console.log(formatJudgement(judgement, run, undefined))
    return EXIT[judgement.verdict]
  }
  if (command !== 'demo') throw new Error('choose a command: bundle or demo')
  if (Object.keys(values).length > 0) throw new Error('demo takes no options')
  const baseline = await measureBundle({ trigger: 'demo', command: `${COMMAND} demo` })
  const over = async (fault?: 'oversized') => {
    const run = await measureBundle({ ...(fault && { fault }), trigger: 'demo', command: `${COMMAND} demo` })
    const judgement = judge({ budget, candidate: run, baseline, scope: 'all' })
    console.log(`\n## ${fault ?? 'corrected'}\n\n${formatJudgement(judgement, run, baseline)}`)
    return judgement.rows.filter(({ status }) => status === 'over').map(({ metric }) => metric)
  }
  const oversized = await over('oversized')
  const corrected = await over()
  const detected = oversized.includes('jsBytes') && oversized.includes('jsGzipBytes') && corrected.length === 0
  console.log(`\nOversized page over: ${oversized.join(', ') || 'none'}. Corrected page over: ${corrected.join(', ') || 'none'}.`)
  return detected ? 0 : 1
}

try {
  process.exitCode = await main()
} catch (error) {
  console.error(`could not run: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 2
}
