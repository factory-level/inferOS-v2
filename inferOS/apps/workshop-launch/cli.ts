#!/usr/bin/env node
// Starts, lists, checks and stops one local Workshop per Git worktree. See inferOS/docs/workshop-launch.md.
// Exits 0 if done, 1 if it refused or the run is not healthy, and 2 if the command could not run.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { constants, userInfo } from 'node:os'
import { basename, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const USAGE = `Usage: node inferOS/apps/workshop-launch/cli.ts <command> [options]

  start    Start this worktree's Workshop and wait until it is ready
           --hot  --port <n>  --owner <name>  --timeout <seconds>
  list     Show every worktree's Workshop
  status   Show this worktree's Workshop
  stop     Stop this worktree's Workshop   --run <id>  --forget
  run      Run a command against this worktree's Workshop: run -- pnpm cf-os api --username dev whoami

  --worktree <path>  Use another worktree   --json  Print JSON   --redact  Hide paths and owners`

async function main(): Promise<number> {
  const { LaunchError } = await import('./worktree.ts')
  const split = process.argv.indexOf('--')
  const command = split === -1 ? [] : process.argv.slice(split + 1)
  const { values, positionals: [name, ...extra] } = parseArgs({
    args: process.argv.slice(2, split === -1 ? undefined : split),
    allowPositionals: true,
    options: {
      worktree: { type: 'string', default: process.cwd() }, json: { type: 'boolean', default: false },
      redact: { type: 'boolean', default: false }, hot: { type: 'boolean', default: false }, port: { type: 'string' },
      owner: { type: 'string' }, timeout: { type: 'string', default: '900' }, run: { type: 'string' },
      forget: { type: 'boolean', default: false }, help: { type: 'boolean', default: false },
    },
  })
  if (values.help) {
    console.log(USAGE)
    return 0
  }
  if (name === undefined || extra.length > 0 || (command.length > 0) !== (name === 'run')) throw new Error(USAGE)
  if (process.platform !== 'linux') throw new Error('this launcher needs Linux, because it reads /proc to tell its own processes from others')

  const { listRuns, runStatus, startRun, stopRun } = await import('./launcher.ts')
  const { openRegistry } = await import('./registry.ts')
  type RunView = Awaited<ReturnType<typeof listRuns>>[number]
  const path = resolve(values.worktree)
  const whole = (flag: string, text: string, max: number) => {
    const number = Number(text)
    if (!/^\d+$/.test(text) || number < 1 || number > max) throw new Error(`--${flag} must be a whole number from 1 to ${max}`)
    return number
  }
  const show = (run: RunView): RunView => values.redact
    ? { ...run, worktree: `<path>/${basename(run.worktree)}`, owner: '<owner>', logs: `<state>/${run.runId}` }
    : run
  const print = (data: unknown, text: string) => console.log(values.json ? JSON.stringify(data, null, 2) : text)

  using registry = openRegistry()
  try {
    switch (name) {
      case 'start': {
        const cancel = new AbortController()
        for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => cancel.abort())
        const { run, reused } = await startRun(registry, {
          path, owner: values.owner ?? userInfo().username, mode: values.hot ? 'hot' : 'built',
          port: values.port === undefined ? undefined : whole('port', values.port, 65_535),
          timeoutMs: whole('timeout', values.timeout, 86_400) * 1_000, cancel: cancel.signal,
        })
        print({ ...show(run), reused }, `${reused ? 'Already running' : 'Started'}\n${describe(show(run))}\n\nFor pnpm cf-os api:  export CFOS_API_URL=${run.apiUrl}`)
        return 0
      }
      case 'list': {
        const runs = (await listRuns(registry)).map(show)
        print(runs, runs.length === 0 ? 'No Workshop is running.' : runs.map(describe).join('\n\n'))
        return 0
      }
      case 'status': {
        const run = await runStatus(registry, path)
        print(run ? show(run) : null, run ? describe(show(run)) : 'No Workshop is running for this worktree.')
        return run?.health === 'healthy' ? 0 : 1
      }
      case 'stop': {
        const stopped = await stopRun(registry, { path, runId: values.run, forget: values.forget })
        print({ stopped: stopped ?? null }, stopped ? `Stopped ${stopped}` : 'No Workshop is running for this worktree.')
        return 0
      }
      case 'run': {
        const run = await runStatus(registry, path)
        if (run?.health !== 'healthy') throw new LaunchError(`this worktree has no healthy Workshop${run ? `: ${run.health}, ${run.reason}` : ''}. The command was not run`)
        if (!run.current || !run.readyAt) throw new LaunchError('stop and restart the Workshop on the current revision before using run')
        const [program = '', ...args] = command
        const child = spawn(program, args, { cwd: run.worktree, stdio: 'inherit', env: { ...process.env, CFOS_API_URL: run.apiUrl } })
        const ended: unknown[] = await once(child, 'exit')
        const [code, signal] = ended
        if (typeof code === 'number') return code
        return 128 + (Object.entries(constants.signals).find(([known]) => known === signal)?.[1] ?? 0)
      }
      default:
        throw new Error(USAGE)
    }
  } catch (error) {
    if (!(error instanceof LaunchError)) throw error
    console.error(error.message)
    return 1
  }

  function describe(run: RunView): string {
    const revision = [run.clean ? '' : 'with uncommitted changes', run.current === false ? 'no longer checked out' : ''].filter(Boolean)
    return [
      ['Run', run.runId],
      ['Worktree', `${run.worktreeId}  ${run.worktree}`],
      ['Revision', run.candidateCommit + (revision.length > 0 ? ` (${revision.join(', ')})` : '')],
      ['URL', run.url],
      ['API', run.apiUrl],
      ['Health', run.reason === null ? run.health : `${run.health}: ${run.reason}`],
      ['Owner', run.owner],
      ['Mode', run.mode],
      ['Logs', run.logs],
    ].map(([label = '', value]) => `${label.padEnd(9)} ${value}`).join('\n')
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
