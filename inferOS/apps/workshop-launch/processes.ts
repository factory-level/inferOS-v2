import { readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

/** Process numbers are reused, so a process is only the same one if it also started at the same time. */
export type ProcessId = { pid: number; startTime: string }
type Process = ProcessId & { parent: number; session: number }

const LOOPBACK = new Set(['0100007F', '00000000000000000000000001000000', '0000000000000000FFFF00000100007F'])

/** Unreadable means gone or another user's. Either way it is not ours. */
function attempt<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch {
    return undefined
  }
}

function readProcess(pid: number): Process | undefined {
  const stat = attempt(() => readFileSync(`/proc/${pid}/stat`, 'utf8'))
  if (stat === undefined) return undefined
  // The name comes second, in brackets, and may itself hold spaces and brackets.
  const [state, parent, , session, ...rest] = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
  const startTime = rest[15]
  if (startTime === undefined || state === 'Z' || state === 'X') return undefined
  return { pid, startTime, parent: Number(parent), session: Number(session) }
}

const pidsNow = (): number[] => readdirSync('/proc').filter((name) => /^\d+$/.test(name)).map(Number)

export function identify(pid: number): ProcessId | undefined {
  const found = readProcess(pid)
  return found && { pid, startTime: found.startTime }
}

export const isRunning = ({ pid, startTime }: ProcessId): boolean => readProcess(pid)?.startTime === startTime

/** Process numbers mean nothing after a reboot or in another container, so a run records where its own apply. */
export const processScope = () => ({
  bootId: readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(),
  pidNamespace: readlinkSync('/proc/self/ns/pid'),
})

/**
 * Everything the run started. Each root leads its own session, and its children stay in that session even
 * after their parent dies. Children that open a session of their own are found through their parent.
 */
export function ownedProcesses(roots: readonly ProcessId[], worktree: string): ProcessId[] {
  const all = new Map(pidsNow().flatMap((pid) => {
    const found = readProcess(pid)
    return found ? [[pid, found] as const] : []
  }))
  const owned = new Map<number, Process>()
  for (const root of roots) {
    const leader = all.get(root.pid)
    // The number now belongs to someone else, so its session does too.
    if (leader && leader.startTime !== root.startTime) continue
    for (const member of all.values()) {
      if (member.session !== root.pid) continue
      if (leader || (Number(member.startTime) >= Number(root.startTime) && runsIn(member.pid, worktree))) owned.set(member.pid, member)
    }
  }
  for (const parent of owned.values()) {
    // Visits the children it adds too: a Map's iterator includes entries added while it runs.
    for (const child of all.values()) if (child.parent === parent.pid) owned.set(child.pid, child)
  }
  return [...owned.values()].map(({ pid, startTime }) => ({ pid, startTime }))
}

function runsIn(pid: number, folder: string): boolean {
  const cwd = attempt(() => readlinkSync(`/proc/${pid}/cwd`))
  return cwd !== undefined && (cwd === folder || cwd.startsWith(folder + sep))
}

/** Why `port` is not served by these processes alone on loopback, or undefined when it is. */
export function listenerProblem(port: number, owned: readonly ProcessId[]): string | undefined {
  const hexPort = port.toString(16).toUpperCase().padStart(4, '0')
  const listeners = ['tcp', 'tcp6'].flatMap((table) =>
    (attempt(() => readFileSync(`/proc/net/${table}`, 'utf8')) ?? '').split('\n').slice(1).flatMap((line) => {
      const [, local = '', , state, , , , , , inode] = line.trim().split(/\s+/)
      const [address = '', localPort] = local.split(':')
      return state === '0A' && localPort === hexPort ? [{ address, inode }] : []
    }))
  if (listeners.length === 0) return `nothing is listening on port ${port} yet`
  const sockets = new Set(owned.flatMap(({ pid }) =>
    (attempt(() => readdirSync(`/proc/${pid}/fd`)) ?? []).map((fd) => attempt(() => readlinkSync(`/proc/${pid}/fd/${fd}`)))))
  if (listeners.some(({ inode }) => !sockets.has(`socket:[${inode}]`))) return `port ${port} is held by a process this run did not start`
  if (listeners.some(({ address }) => !LOOPBACK.has(address))) return `port ${port} is open beyond loopback`
  return undefined
}

export type Termination = { roots: readonly ProcessId[]; worktree: string; graceful: boolean; graceMs?: number }

/**
 * Stops the run's processes and returns any that survived. When `graceful`, only the roots are asked first,
 * because run-local passes the signal on to its own tree and a second copy makes it kill at once.
 */
export async function terminate({ roots, worktree, graceful, graceMs = 15_000 }: Termination): Promise<ProcessId[]> {
  const seen = new Map<string, ProcessId>()
  const remaining = () => {
    for (const found of ownedProcesses(roots, worktree)) seen.set(`${found.pid}:${found.startTime}`, found)
    return [...seen.values()].filter(isRunning)
  }
  const gone = async (waitMs: number, each?: (left: ProcessId[]) => void) => {
    const deadline = performance.now() + waitMs
    let left = remaining()
    while (left.length > 0 && performance.now() < deadline) {
      each?.(left)
      await sleep(100)
      left = remaining()
    }
    return left.length === 0
  }
  const send = (targets: readonly ProcessId[], signal: NodeJS.Signals) => {
    // Checked again just before, in case the number was reused. One that ends in between needs nothing.
    for (const target of targets.filter(isRunning)) attempt(() => process.kill(target.pid, signal))
  }
  const first = remaining()
  send(graceful ? roots : first, 'SIGTERM')
  if (await gone(graceMs)) return []
  await gone(5_000, (left) => send(left, 'SIGKILL'))
  return remaining()
}
