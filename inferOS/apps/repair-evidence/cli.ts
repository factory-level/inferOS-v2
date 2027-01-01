#!/usr/bin/env node
// node inferOS/apps/repair-evidence/cli.ts demo
// node inferOS/apps/repair-evidence/cli.ts example <scene>                       one JSON receipt per line
// node inferOS/apps/repair-evidence/cli.ts record --ledger <file> < receipts.jsonl
// node inferOS/apps/repair-evidence/cli.ts status --ledger <file> --case <id> [--head <commit>] [--at <time>]
// node inferOS/apps/repair-evidence/cli.ts handoff --ledger <file> --case <id> --target pr|thread [--head <commit>] [--at <time>]
// node inferOS/apps/repair-evidence/cli.ts browser-case                          what a case about the Workshop journey pins
// node inferOS/apps/repair-evidence/cli.ts browser --ledger <file> --case <id> --run <id> --actor <id> --session <id> --worktree <id>
//   --faulty <folder> --healthy <folder> --repair <folder> --repair <folder> [--check <name>=passed|failed|unavailable] [--cost <usd>]
// Exits 0 when proven or recorded, 1 when refused, stopped or waiting for a person, 2 when incomplete.
import { text } from 'node:stream/consumers'
import { parseArgs } from 'node:util'
import { beginEvidence } from '../../infra/checkout/revision.ts'
import type { Status } from './records.ts'

const EXIT: Record<Status, 0 | 1 | 2> = {
  verified: 0, closed: 0,
  triage: 1, 'needs-review': 1, reopened: 1, paused: 1,
  'awaiting-before-test': 2, 'awaiting-fix': 2, repairing: 2, 'awaiting-verification': 2, 'merged-unproven': 2,
}
const print = (value: unknown) => console.log(JSON.stringify(value, null, 2))

/** A problem that is safe to print: it never repeats what was supplied. */
class Incomplete extends Error {}

function required(value: string | undefined, name: string): string {
  if (!value) throw new Incomplete(`Give --${name}.`)
  return value
}

async function record(path: string): Promise<number> {
  const { z } = await import('zod')
  const { openLedger } = await import('./ledger.ts')
  const lines = (await text(process.stdin)).split('\n').filter((line) => line.trim() !== '')
  if (lines.length === 0) throw new Incomplete('No receipts on standard input.')
  const ledger = openLedger(path)
  try {
    for (const [index, line] of lines.entries()) {
      try {
        const answer = ledger.append(JSON.parse(line), new Date())
        console.log(JSON.stringify({ line: index + 1, ...answer }))
        if (answer.status === 'refused') return 1
      } catch (error) {
        if (error instanceof SyntaxError) throw new Incomplete(`Line ${index + 1} is not JSON.`, { cause: error })
        if (!(error instanceof z.ZodError)) throw error
        const fields = [...new Set(error.issues.map((issue) => issue.path.join('.') || 'record'))]
        throw new Incomplete(`Line ${index + 1} is not a valid receipt: ${fields.join(', ')}`, { cause: error })
      }
    }
    return 0
  } finally {
    ledger.close()
  }
}

type Values = Partial<Record<'ledger' | 'case' | 'run' | 'actor' | 'session' | 'worktree' | 'faulty' | 'healthy' | 'cost', string>> & { repair?: string[]; check?: string[] }

/** Prints one verification receipt for `record`. Nothing is stored here. */
async function browser(values: Values): Promise<number> {
  const { z } = await import('zod')
  const { NoReceipt, verificationFrom } = await import('./browser.ts')
  const { openLedger } = await import('./ledger.ts')
  const { view } = await import('./judge.ts')
  const give = (name: Exclude<keyof Values, 'repair' | 'check'>) => required(values[name], name)
  const claims = z.object({ costUsd: z.number().nonnegative().nullable(), checks: z.array(z.object({ name: z.string(), result: z.enum(['passed', 'failed', 'unavailable']) })) })
    .safeParse({
      costUsd: values.cost === undefined ? null : Number(values.cost),
      checks: (values.check ?? []).map((check) => { const [name, result] = check.split('='); return { name, result } }),
    })
  if (!claims.success) throw new Incomplete('Give --check as <name>=passed, failed or unavailable, and --cost as a number.')
  const actor = { id: give('actor'), session: give('session'), worktree: give('worktree') }
  const folders = { faulty: give('faulty'), healthy: give('healthy'), repair: values.repair ?? [] }
  const ledger = openLedger(give('ledger'), { readOnly: true })
  try {
    const records = ledger.read(give('case'))
    if (records.length === 0) throw new Incomplete('This ledger has no such case.')
    const { opened, before, attempts } = view(records)
    const [test, fix] = [before.at(-1), attempts.at(-1)?.fix]
    if (!test || !fix) throw new Incomplete('This case has no repair to verify.')
    console.log(JSON.stringify(verificationFrom(process.cwd(), opened, test, fix, folders, { runId: give('run'), actor, ...claims.data })))
    return 0
  } catch (error) {
    throw error instanceof NoReceipt ? new Incomplete(error.message, { cause: error }) : error
  } finally {
    ledger.close()
  }
}

async function main(): Promise<number> {
  const { positionals: [command, scene, ...extra], values } = parseArgs({
    allowPositionals: true,
    options: {
      ledger: { type: 'string' }, case: { type: 'string' }, head: { type: 'string' },
      at: { type: 'string' }, target: { type: 'string' },
      run: { type: 'string' }, actor: { type: 'string' }, session: { type: 'string' }, worktree: { type: 'string' }, cost: { type: 'string' },
      faulty: { type: 'string' }, healthy: { type: 'string' }, repair: { type: 'string', multiple: true }, check: { type: 'string', multiple: true },
    },
  })
  if (extra.length > 0 || (scene !== undefined && command !== 'example')) throw new Incomplete('Too many arguments.')

  if (command === 'demo') {
    const finish = beginEvidence()
    const { demonstrate } = await import('./demo.ts')
    const result = demonstrate()
    print({ command: 'node inferOS/apps/repair-evidence/cli.ts demo', node: process.version, ...finish(), ...result })
    return result.matched ? 0 : 1
  }
  if (command === 'example') {
    const { sceneNames, scenes } = await import('./examples.ts')
    const name = sceneNames.find((item) => item === scene)
    if (!name) throw new Incomplete(`Name a scene: ${sceneNames.join(', ')}.`)
    for (const receipt of scenes[name].records) console.log(JSON.stringify(receipt))
    return 0
  }
  if (command === 'browser-case') {
    const { browserCase } = await import('./browser.ts')
    print(browserCase())
    return 0
  }
  if (command === 'browser') return browser(values)
  if (command === 'record') return record(required(values.ledger, 'ledger'))
  if (command !== 'status' && command !== 'handoff') throw new Incomplete('Use demo, example, browser-case, browser, record, status or handoff.')

  const now = values.at === undefined ? new Date() : new Date(values.at)
  if (Number.isNaN(now.getTime())) throw new Incomplete('--at is not a time.')
  if (values.head !== undefined && !/^[a-f0-9]{40}$/.test(values.head)) throw new Incomplete('--head is not a full commit ID.')
  const target = values.target === 'pr' || values.target === 'thread' ? values.target : undefined
  if (command === 'handoff' && !target) throw new Incomplete('Give --target pr or --target thread.')

  const { openLedger } = await import('./ledger.ts')
  const { assess } = await import('./judge.ts')
  const ledger = openLedger(required(values.ledger, 'ledger'), { readOnly: true })
  try {
    const records = ledger.read(required(values.case, 'case'))
    if (records.length === 0) throw new Incomplete('This ledger has no such case.')
    const when = { now, head: values.head }
    const report = assess(records, when)
    if (command === 'handoff' && target) {
      const { renderHandoff } = await import('./handoff.ts')
      console.log(renderHandoff(records, when, target))
    } else {
      print({ ...report, clock: values.at === undefined ? 'system' : 'supplied', assessedAt: now.toISOString() })
    }
    return EXIT[report.status]
  } finally {
    ledger.close()
  }
}

try {
  process.exitCode = await main()
} catch (error) {
  console.error(`repair-evidence: incomplete. ${error instanceof Incomplete ? error.message : 'Check the arguments, the ledger file and the installed dependencies.'}`)
  process.exitCode = 2
}
