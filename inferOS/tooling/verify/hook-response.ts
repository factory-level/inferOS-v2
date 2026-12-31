import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { verify } from './command.ts'
import type { Status } from './pipeline.ts'
import { formatStage, formatVerdict, type Report } from './report.ts'
import { changedFiles, fingerprint, repositoryRoot, resolveBase } from './repository.ts'

/** Shorter than the timeout in the client's settings, because a client treats its own as harmless. */
const TIME_LIMIT_MILLISECONDS = 100_000

export type HookEvent = 'edit' | 'stop'

export interface HookResponse {
  /** 0 lets the agent go on. 2 gives it `stderr` to act on. */
  exitCode: 0 | 2
  stdout: string
  stderr: string
}

/** The last verdict on one state of the checkout. */
export interface Verdict {
  fingerprint: string
  status: Status
  message: string
}

const SILENT: HookResponse = { exitCode: 0, stdout: '', stderr: '' }

/** Picks the fields we use from the client's JSON. */
export function readInput(text: string): { cwd: string; alreadyContinued: boolean } {
  const input: unknown = JSON.parse(text)
  if (typeof input !== 'object' || input === null) throw new Error('the hook input is not an object')
  return {
    cwd: 'cwd' in input && typeof input.cwd === 'string' ? input.cwd : process.cwd(),
    alreadyContinued: 'stop_hook_active' in input && input.stop_hook_active === true,
  }
}

/**
 * What to tell the client. An edit always gets the verdict. The end of a turn is refused once; if
 * the checks are still not green after that, the agent stops and the person is told.
 */
export function decide(event: HookEvent, { status, message }: Verdict, alreadyContinued: boolean): HookResponse {
  if (status === 'passed') return SILENT
  if (event === 'edit' || !alreadyContinued) return { exitCode: 2, stdout: '', stderr: message }
  return { ...SILENT, stdout: JSON.stringify({ systemMessage: `Stopped without a pass.\n${message}` }) }
}

export function describe(report: Report): string {
  return [
    ...report.stages.filter(({ status }) => status !== 'passed').map(formatStage),
    formatVerdict(report),
    'Fix what these lines name. If a check could not run, say so. Do not report the work as done or edit the checks.',
  ].join('\n')
}

const verdictFile = (root: string) =>
  join(tmpdir(), `inferos-verify-${process.getuid?.() ?? 'user'}-${createHash('sha256').update(root).digest('hex').slice(0, 16)}`)

function readVerdict(root: string): Verdict | undefined {
  let lines: string[]
  try {
    lines = readFileSync(verdictFile(root), 'utf8').split('\n')
  } catch {
    return undefined
  }
  const [state = '', status, ...message] = lines
  // A check that could not run may work the next time, so that verdict is never reused.
  if (status !== 'passed' && status !== 'failed') return undefined
  return { fingerprint: state, status, message: message.join('\n') }
}

function saveVerdict(root: string, verdict: Verdict): void {
  try {
    writeFileSync(
      verdictFile(root), [verdict.fingerprint, verdict.status, verdict.message].join('\n'), { mode: 0o600 })
  } catch {
    // It only saves time. Without it, the next hook runs the checks again.
  }
}

/** Handles one hook call. */
export async function respond(event: HookEvent, input: string): Promise<HookResponse> {
  const { cwd, alreadyContinued } = readInput(input)
  const root = repositoryRoot(cwd)
  const state = fingerprint(root)
  const known = readVerdict(root)
  if (known?.fingerprint === state) {
    // Most shell commands change nothing. The agent has already heard this verdict.
    return event === 'edit' ? SILENT : decide(event, known, alreadyContinued)
  }
  const base = resolveBase(root)
  if (changedFiles(root, base).length === 0) return SILENT
  const report = await verify(root, 'fast', { base, signal: AbortSignal.timeout(TIME_LIMIT_MILLISECONDS) })
  const verdict: Verdict = { fingerprint: state, status: report.status, message: describe(report) }
  saveVerdict(root, verdict)
  return decide(event, verdict, alreadyContinued)
}
