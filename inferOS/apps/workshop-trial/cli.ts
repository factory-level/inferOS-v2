#!/usr/bin/env node
// Starts, lists, checks and removes disposable Workshops. See inferOS/docs/workshop-trial.md.
// Exits 0 if done, 1 if it refused, failed or left something held, and 2 if the command could not run.
import { userInfo } from 'node:os'
import { parseArgs } from 'node:util'

const USAGE = `Usage: node inferOS/apps/workshop-trial/cli.ts <command>

  start [--commit <revision>] [--timeout <seconds>]   Make a worktree, install, build and start its Workshop
  use <attempt>                                       Check it, and print its addresses and environment
  list                                                Show every attempt of the last 14 days
  stop <attempt>                                      Stop it and remove what it had
  recover                                             Clean up after interrupted commands`

async function main(): Promise<number> {
  const { values, positionals: [name, attemptId, ...extra] } = parseArgs({
    allowPositionals: true, options: { commit: { type: 'string' }, timeout: { type: 'string', default: '1200' } },
  })
  const needsAttempt = name === 'use' || name === 'stop'
  const seconds = Number(values.timeout)
  if (extra.length > 0 || needsAttempt !== (attemptId !== undefined) || !Number.isInteger(seconds) || seconds < 1 || seconds > 86_400) {
    throw new Error(USAGE)
  }
  const { openWorkshopTrials, TrialError } = await import('./trials.ts')
  const { openRegistry } = await import('../workshop-launch/registry.ts')
  using registry = openRegistry()
  const print = (value: unknown) => console.log(JSON.stringify(value, null, 2))
  try {
    using trials = await openWorkshopTrials({ repository: process.cwd(), registry })
    if (name === 'start') {
      const cancel = new AbortController()
      for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => cancel.abort())
      print(await trials.start({
        owner: userInfo().username, signal: cancel.signal, timeoutMs: seconds * 1_000, outlivesManager: true,
        ...(values.commit === undefined ? {} : { commit: values.commit }),
      }))
    } else if (name === 'use' && attemptId !== undefined) print(await trials.use(attemptId))
    else if (name === 'stop' && attemptId !== undefined) print(await trials.stop(attemptId))
    else if (name === 'list') print(trials.list())
    else if (name === 'recover') {
      const results = await trials.recover()
      print(results)
      return results.some(({ result }) => result === 'held' || result === 'unverifiable') ? 1 : 0
    } else throw new Error(USAGE)
    return 0
  } catch (error) {
    if (!(error instanceof TrialError)) throw error
    console.error(error.message)
    return 1
  }
}

try {
  process.exitCode = await main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 2
}
// A server that never confirms a closed WebSocket would otherwise keep this process open.
process.stdout.write('', () => process.exit())
