/** Runs cases on a disposable checkout and records what happened, without judging it. */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Identity, Kind, Run } from '../../libs/evidence/index.ts'
import { repairedId, type Case } from './cases.ts'
import { publishable, type Checkout } from './checkout.ts'

interface Details {
  base: string
  identity: Identity
}

type Attempt = Pick<Case, 'id' | 'kind' | 'args' | 'exit' | 'shows' | 'input' | 'surroundings' | 'changes' | 'task' | 'folder'>

/** Runs one case, then the same work without the mistake. Leaves the checkout as it was. */
export async function runCase(item: Case, checkout: Checkout, details: Details): Promise<Run[]> {
  const runs = [await attempt(item, checkout, details)]
  if (item.repaired) {
    const { args = item.args, shows } = item.repaired
    const kind: Kind = 'corrected'
    const folder = item.folder === undefined ? {} : { folder: item.folder }
    runs.push(await attempt({ id: repairedId(item.id), kind, args, exit: 0, shows, ...folder }, checkout, details))
  }
  return runs
}

async function attempt(wanted: Attempt, checkout: Checkout, { base, identity }: Details): Promise<Run> {
  const facts: Run = {
    at: new Date().toISOString(), case: wanted.id, kind: wanted.kind, base, ...identity,
    expectedExit: wanted.exit, exit: null, missing: [], observed: '', seconds: 0, attempts: 1, intervention: 'none',
  }
  const [script = ''] = wanted.args
  if (!script.startsWith('-') && !existsSync(join(checkout.root, wanted.folder ?? '', script))) {
    return { ...facts, observed: `${script} is not in this commit` }
  }
  try {
    if (wanted.task !== undefined) {
      const started = await checkout.run({ args: ['inferOS/tooling/task/task.ts', 'start', wanted.task] })
      if (started.code !== 0) throw new Error(`task ${wanted.task} did not start`)
    }
    checkout.change(wanted.changes ?? [])
    const { code, output, seconds } = await checkout.run(wanted)
    const lines = output.split('\n')
    const proof = new Set(wanted.shows.flatMap((text) => lines.find((line) => line.includes(text)) ?? []))
    return {
      ...facts, exit: code, seconds: Math.round(seconds * 10) / 10,
      missing: wanted.shows.filter((text) => !output.includes(text)),
      observed: [...proof].map((line) => publishable(line, checkout.root)).join('; '),
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return { ...facts, observed: publishable(`could not prepare it: ${reason}`, checkout.root) }
  } finally {
    checkout.restore()
  }
}
