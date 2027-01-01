// node inferOS/apps/draft-performance/cli.ts <command>
//   check                                      counts of the real draft paths against the budget
//   measure --out <new folder> [--profile counts|timings] [--isolated]
//   compare --candidate <run.json> [--baseline <run.json>]
//   demo                                       planted mistakes on a simulated clock
//   load [--seed <n>] [--tasks <n>] [--store memory|sqlite] [--mistake <fixture>] [--out <new folder>]
//   model [--fixture <name>]                   unavailable by default, optionally simulated
// Exits 0 when the budget is kept, 1 when it is not and 2 when there is no verdict. See docs/performance.md.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import type { Budget, RunRecord, Verdict } from '../../libs/performance-budget/index.ts'

const EXIT: Record<Verdict, number> = { passed: 0, failed: 1, inconclusive: 2 }
const COMMAND = 'node inferOS/apps/draft-performance/cli.ts'

async function report(candidate: RunRecord, baseline: RunRecord | undefined, scope: 'counts' | 'all', against: Budget): Promise<number> {
  const { judge, formatJudgement } = await import('../../libs/performance-budget/index.ts')
  const judgement = judge({ budget: against, candidate, baseline, scope })
  console.log(`Budget v${against.version} for ${against.workload.name}. Scope: ${scope}.`)
  console.log(formatJudgement(judgement, candidate, baseline))
  return EXIT[judgement.verdict]
}

async function demo(): Promise<number> {
  const { judge } = await import('../../libs/performance-budget/index.ts')
  const { budget, runDrafts } = await import('./measure.ts')
  const { CANDIDATES } = await import('./candidates.ts')
  const simulate = async (candidate: (typeof CANDIDATES)[number]) =>
    (await runDrafts({ profile: 'simulated', candidate, trigger: 'demo', command: `${COMMAND} demo` })).run
  const baseline = await simulate('current')
  const results: string[] = []
  let exit = 0
  for (const name of [...CANDIDATES.slice(1), CANDIDATES[0]]) {
    const { verdict, rows, broken } = judge({ budget, candidate: await simulate(name), baseline, scope: 'all' })
    const over = [...new Set(rows.filter(({ status }) => status === 'over').map(({ metric, gate }) => `${metric} (${gate})`))]
    const detected = {
      current: verdict === 'passed' && over.length === 0,
      'extra-read': verdict === 'failed' && over.includes('queries (blocking)'),
      'slow-service': verdict === 'passed' && over.includes('endToEndMs (advisory)'),
      'skips-permission': broken.some((message) => message.includes('/revoked:')),
      'writes-twice': broken.some((message) => message.includes('stored 2 new revisions')),
      'hides-conflict': broken.some((message) => message.includes('/conflict:')),
    }[name]
    if (verdict === 'inconclusive') exit = 2
    else if (!detected && exit === 0) exit = 1
    results.push(`${name === 'current' ? 'corrected' : name}: ${verdict}. Over: ${over.join(', ') || 'none'}. Broken: ${broken.length === 0 ? 'none' : `${broken.length}, such as ${broken.at(-1)}`}`)
  }
  console.log(`Simulated clock, so these times say nothing about a real machine.\n${results.join('\n')}`)
  return exit
}

async function main(): Promise<number> {
  // Load only the selected fixture inside the error boundary. An absent budget has no verdict.
  const { z } = await import('zod')
  const { values, positionals: [command, ...extra] } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string' }, profile: { type: 'string' }, isolated: { type: 'boolean' },
      candidate: { type: 'string' }, baseline: { type: 'string' }, seed: { type: 'string' }, tasks: { type: 'string' },
      fixture: { type: 'string' }, store: { type: 'string' }, mistake: { type: 'string' },
    },
  })
  if (extra.length > 0) throw new Error('give one command')
  const options: Record<string, string[]> = {
    measure: ['out', 'profile', 'isolated'], compare: ['candidate', 'baseline'],
    model: ['fixture'], load: ['seed', 'tasks', 'store', 'mistake', 'out'],
  }
  for (const option of Object.keys(values)) {
    if (!command || !options[command]?.includes(option)) throw new Error(`--${option} does not apply here`)
  }
  switch (command) {
    case 'check': {
      const { budget, runDrafts } = await import('./measure.ts')
      return report((await runDrafts({ profile: 'counts', trigger: 'check', command: `${COMMAND} check` })).run, undefined, 'counts', budget)
    }
    case 'measure': {
      const { budget, runDrafts } = await import('./measure.ts')
      if (values.out === undefined) throw new Error('measure needs --out')
      const profile = z.enum(['counts', 'timings']).parse(values.profile ?? 'counts')
      if (values.isolated && profile !== 'timings') throw new Error('only the timings profile accepts --isolated')
      const { run, traces } = await runDrafts({
        profile, isolated: values.isolated ?? false, trigger: 'measure',
        command: `${COMMAND} measure --profile ${profile}${values.isolated ? ' --isolated' : ''} --out "$(mktemp -d)/evidence"`,
      })
      // Fails if it exists: a record that was reviewed is never replaced.
      mkdirSync(values.out)
      writeFileSync(join(values.out, 'run.json'), `${JSON.stringify(run, undefined, 2)}\n`)
      writeFileSync(join(values.out, 'trace.jsonl'), traces.flatMap(({ operation, events }) =>
        events.map((event) => `${JSON.stringify({ operation, event })}\n`)).join(''))
      writeFileSync(join(values.out, 'events.jsonl'), traces.flatMap(({ events }) =>
        events.map((event) => `${JSON.stringify(event)}\n`)).join(''))
      return report(run, undefined, profile === 'timings' ? 'all' : 'counts', budget)
    }
    case 'compare': {
      if (values.candidate === undefined) throw new Error('compare needs --candidate')
      const { runRecord } = await import('../../libs/performance-budget/index.ts')
      const readRun = (file: string): RunRecord => runRecord.parse(JSON.parse(readFileSync(file, 'utf8')))
      const candidate = readRun(values.candidate)
      const policy = candidate.workload.name === 'drafts' ? (await import('./measure.ts')).budget
        : candidate.workload.name === 'draft-load' ? (await import('../draft-load/load.ts')).budget
        : candidate.workload.name === 'local-model' ? (await import('../model-performance/measure-model.ts')).budget
        : candidate.workload.name === 'screen-bundle' ? (await import('../screen-performance/budgets.ts')).bundleBudget
        : candidate.workload.name === 'screen-browser' ? (await import('../screen-performance/budgets.ts')).browserBudget : undefined
      if (!policy) throw new Error('unknown workload')
      return report(candidate, values.baseline === undefined ? undefined : readRun(values.baseline), 'all', policy)
    }
    case 'demo':
      return demo()
    case 'load': {
      const { budget: loadBudget, LOAD, runLoad } = await import('../draft-load/load.ts')
      const number = z.coerce.number().int().min(1)
      // No more than the case was written for: a larger one needs an isolated machine.
      const tasks = number.max(LOAD.tasks).parse(values.tasks ?? LOAD.tasks)
      const store = z.enum(['memory', 'sqlite']).optional().parse(values.store)
      const mistake = z.enum(['new-key-after-lost-answer', 'gives-up', 'retries-stale-save']).optional().parse(values.mistake)
      const run = await runLoad({ ...LOAD, tasks, seed: number.parse(values.seed ?? LOAD.seed), stores: store ? [store] : LOAD.stores, mistake })
      if (values.out !== undefined) {
        mkdirSync(values.out)
        writeFileSync(join(values.out, 'run.json'), `${JSON.stringify(run, undefined, 2)}\n`)
      }
      if (!store) return report(run, undefined, 'counts', loadBudget)
      console.log(`Single-store replay for ${store} only. Rerun without --store to check both stores.`)
      const rules = loadBudget.rules.map((rule) => ({
        ...rule, operations: rule.operations.filter((name) => name.startsWith(`${store}/`)),
      })).filter((rule) => rule.operations.length > 0)
      return report(run, undefined, 'counts', { ...loadBudget, rules })
    }
    case 'model': {
      const { budget: modelBudget, FIXTURES, runModel } = await import('../model-performance/measure-model.ts')
      if (values.fixture === undefined) {
        return report(await runModel({ kind: 'missing', reason: 'no local model is connected' }), undefined, 'all', modelBudget)
      }
      const fixture = z.enum(FIXTURES).parse(values.fixture)
      const baseline = await runModel({ kind: 'fixture', fixture: 'reference' })
      return report(await runModel({ kind: 'fixture', fixture }), baseline, 'all', modelBudget)
    }
    default:
      throw new Error('choose a command: check, measure, compare, demo, load or model')
  }
}

try {
  process.exitCode = await main()
} catch (error) {
  console.error(`could not run: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 2
}
