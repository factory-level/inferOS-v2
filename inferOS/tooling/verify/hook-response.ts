import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { INSIDE_AGENT_TASK } from '../agent-task/run-task.ts'
import { raiseRequest } from '../protected-files/request.ts'
import { verify } from './command.ts'
import type { Status } from './pipeline.ts'
import { formatStage, formatVerdict, type Report } from './report.ts'
import { changedFiles, fingerprint, repositoryRoot, resolveBase } from './repository.ts'
import { endTurn, judgeStop, readTurn, saveTurn } from './turn-budget.ts'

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
const sendBack = (message: string): HookResponse => ({ exitCode: 2, stdout: '', stderr: message })
const tellPerson = (message: string): HookResponse => ({ ...SILENT, stdout: JSON.stringify({ systemMessage: message }) })

const hookInput = z.object({
  cwd: z.string().optional(),
  session_id: z.string().optional(),
  stop_hook_active: z.boolean().optional(),
})

/** Picks the fields we use from the client's JSON. */
export function readInput(text: string): { cwd: string; session: string; continued: boolean } {
  const json: unknown = JSON.parse(text)
  const { cwd, session_id: session, stop_hook_active: continued } = hookInput.parse(json)
  return { cwd: cwd ?? process.cwd(), session: session ?? 'unnamed', continued: continued === true }
}

export function describe(report: Report): string {
  return [
    ...report.stages.filter(({ status }) => status !== 'passed').map(formatStage),
    formatVerdict(report),
    'Fix what these lines name. If a check could not run, say so. Do not report the work as done or edit the checks.',
  ].join('\n')
}

const stateFile = (kind: 'verdict' | 'turn', ...key: string[]) => join(
  tmpdir(),
  `inferos-${kind}-${process.getuid?.() ?? 'user'}-${createHash('sha256').update(key.join('\0')).digest('hex').slice(0, 16)}`,
)

function readVerdict(root: string): Verdict | undefined {
  let lines: string[]
  try {
    lines = readFileSync(stateFile('verdict', root), 'utf8').split('\n')
  } catch {
    return undefined
  }
  const [state = '', status, _event, ...message] = lines
  // A check that could not run may work the next time, so that verdict is never reused.
  if (status !== 'passed' && status !== 'failed') return undefined
  return { fingerprint: state, status, message: message.join('\n') }
}

/** Also records which hook reached the verdict, so that prove-clients.ts can tell them apart. */
function saveVerdict(root: string, event: HookEvent, { fingerprint: state, status, message }: Verdict): void {
  try {
    writeFileSync(stateFile('verdict', root), [state, status, event, message].join('\n'), { mode: 0o600 })
  } catch {
    // It only saves time. Without it, the next hook runs the checks again.
  }
}

/** Runs the fast checks, or reuses the last verdict if nothing changed since. */
async function judge(root: string, event: HookEvent): Promise<{ verdict: Verdict; repeated: boolean }> {
  const state = fingerprint(root)
  const known = readVerdict(root)
  if (known?.fingerprint === state) return { verdict: known, repeated: true }
  const base = resolveBase(root)
  if (changedFiles(root, base).length === 0) {
    return { verdict: { fingerprint: state, status: 'passed', message: '' }, repeated: false }
  }
  const report = await verify(root, 'fast', { base, signal: AbortSignal.timeout(TIME_LIMIT_MILLISECONDS) })
  const verdict: Verdict = { fingerprint: state, status: report.status, message: describe(report) }
  saveVerdict(root, event, verdict)
  return { verdict, repeated: false }
}

/** Names changes that wait for a maintainer. A failure is reported, because silence would read as none. */
function findDecisionNeeded(root: string, status: Status): string | undefined {
  try {
    return raiseRequest(root, resolveBase(root), `fast checks ${status}`)
  } catch (error) {
    return `Could not tell whether this change needs a maintainer's review. ${error instanceof Error ? error.message : String(error)}`
  }
}

/** Handles one hook call. An edit always gets the verdict. The end of a turn is refused within law 12's limits. */
export async function respond(event: HookEvent, input: string): Promise<HookResponse> {
  const { cwd, session, continued } = readInput(input)
  // Law 12's runner checks the result itself and counts the attempts. Sending its client back here
  // would add attempts that nobody counts.
  if (event === 'stop' && process.env[INSIDE_AGENT_TASK] !== undefined) return SILENT
  const root = repositoryRoot(cwd)
  const { verdict, repeated } = await judge(root, event)
  // Most shell commands change nothing, and the agent has already heard this verdict.
  if (event === 'edit') return verdict.status === 'passed' || repeated ? SILENT : sendBack(verdict.message)

  const file = stateFile('turn', root, session)
  if (verdict.status === 'passed') {
    endTurn(file)
    const decision = findDecisionNeeded(root, verdict.status)
    return decision === undefined ? SILENT : tellPerson(decision)
  }
  const judgement = judgeStop(continued, readTurn(file), verdict, Date.now())
  if (!judgement.sendBack) {
    endTurn(file)
    const decision = findDecisionNeeded(root, verdict.status)
    return tellPerson([`Stopped without a pass (${judgement.reason}).`, verdict.message, decision ?? []].flat().join('\n'))
  }
  try {
    saveTurn(file, judgement.turn)
  } catch {
    // The next call then finds no record and stops the turn.
  }
  return sendBack(verdict.message)
}
