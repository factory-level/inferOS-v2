// Runs one command for process.ts and stops everything it started when the runner says so or dies.
// The runner holds an IPC channel to this process, so losing the channel covers cancellation, the
// time limit and a killed runner alike. It is started detached and so leads its own process group,
// which also catches background processes that outlived the parent that started them.

import { spawn } from 'node:child_process'
import { killProcessTreeEscalating } from '@gadgets/scripts/kill-process-tree'

const GRACE_MS = 3_000

/** Sent to the runner when the command ends by itself. */
export type CommandEnd = { code: number | null; error?: string }

const [command, ...args] = process.argv.slice(2)
if (command === undefined || process.send === undefined) {
  console.error('supervisor.ts is internal: agent-task starts it over an IPC channel')
  process.exit(2)
}

let ending = false
const child = spawn(command, args, { stdio: 'inherit' })
child.on('error', (error) => finish({ code: null, error: error.message }))
child.on('exit', (code) => finish({ code }))
process.on('disconnect', () => { void stop() })
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { void stop() })

function finish(end: CommandEnd): void {
  if (ending) return
  ending = true
  process.send?.(end, () => killGroup())
}

async function stop(): Promise<void> {
  if (ending) return
  ending = true
  if (child.pid !== undefined) await killProcessTreeEscalating(child.pid, { graceMs: GRACE_MS })
  killGroup()
}

/** Ends this process too. */
function killGroup(): void {
  process.kill(-process.pid, 'SIGKILL')
}
