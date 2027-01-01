import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'

/**
 * One process, told apart from a later one that got the same number. `boot` and `init` say which
 * machine start and which container or sandbox the number belongs to.
 */
export const processIdentity = z.strictObject({
  boot: z.string(), init: z.string(), pid: z.int().min(2), start: z.string(),
})
export type ProcessIdentity = z.infer<typeof processIdentity>

function readStat(pid: number): { state: string; start: string } | undefined {
  let text: string
  try {
    text = readFileSync(`/proc/${pid}/stat`, 'utf8')
  } catch (error) {
    if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ESRCH')) return undefined
    throw error
  }
  // The name of the program, in brackets, may itself hold spaces and brackets.
  const fields = text.slice(text.lastIndexOf(')') + 2).split(' ')
  const [state, start] = [fields[0], fields[19]]
  if (state === undefined || start === undefined) throw new Error('unexpected /proc format')
  return { state, start }
}

function readPlace(): { boot: string; init: string } {
  const init = readStat(1)
  if (init === undefined) throw new Error('process identities need Linux /proc')
  return { boot: readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(), init: init.start }
}

export function identifyProcess(pid: number): ProcessIdentity {
  const stat = readStat(pid)
  if (stat === undefined) throw new Error('the process has already ended')
  return { ...readPlace(), pid, start: stat.start }
}

/** `unknown` when the number belongs to another sandbox, where this process cannot look. */
export function processState({ boot, init, pid, start }: ProcessIdentity): 'running' | 'gone' | 'unknown' {
  const place = readPlace()
  if (place.boot !== boot) return 'gone'
  if (place.init !== init) return 'unknown'
  const stat = readStat(pid)
  return stat === undefined || stat.start !== start || stat.state === 'Z' ? 'gone' : 'running'
}

/** The most memory the process has used so far, or null once it has ended. */
export function peakMemoryMiB(pid: number): number | null {
  try {
    const kib = /^VmHWM:\s+(\d+) kB$/m.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1]
    return kib === undefined ? null : Math.round(Number(kib) / 1024)
  } catch {
    return null
  }
}

/** Ends exactly this process. False if that could not be confirmed. Never signals a reused number. */
export async function stopProcess(target: ProcessIdentity, graceMs = 300): Promise<boolean> {
  for (const [signal, waitMs] of [['SIGTERM', graceMs], ['SIGKILL', 3_000]] as const) {
    if (processState(target) !== 'running') break
    try {
      process.kill(target.pid, signal)
    } catch {
      // It ended in between, or belongs to someone else. The state below decides.
    }
    const until = performance.now() + waitMs
    while (processState(target) === 'running' && performance.now() < until) await sleep(10)
  }
  return processState(target) === 'gone'
}
