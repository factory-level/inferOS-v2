// How often the end-of-turn hook may send an agent back. The limits are law 12's. Only the record of
// one turn is kept here, because each hook call is a new process.

import { createHash } from 'node:crypto'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import { DEFAULT_LIMITS, nextStep, stableFailureText } from '../../domains/agent-budget/index.ts'
import type { Status } from './pipeline.ts'

const turnRecord = z.object({
  startedAt: z.number(),
  /** What was still wrong after each time the agent was sent back. */
  failures: z.array(z.string()),
})

export type Turn = z.infer<typeof turnRecord>

export type Judgement = { sendBack: true; turn: Turn } | { sendBack: false; reason: string }

/**
 * Whether a turn that ended without a pass goes on. `continued` is true when this hook already sent
 * the agent back in this turn. `turn` is the record of that, if it could be read.
 */
export function judgeStop(
  continued: boolean, turn: Turn | undefined, { status, message }: { status: Status; message: string }, now: number,
): Judgement {
  if (!continued) return { sendBack: true, turn: { startedAt: now, failures: [] } }
  // Without the record the count is unknown, and an unknown count must not become an endless loop.
  if (turn === undefined) return { sendBack: false, reason: 'the attempts so far are unknown' }
  // As in law 12's runner: a check that cannot run gives the agent nothing to fix.
  if (status === 'incomplete') return { sendBack: false, reason: 'a check could not run' }
  const failure = createHash('sha256').update(stableFailureText(message)).digest('hex')
  const failures = [...turn.failures, failure]
  const step = nextStep({
    limits: DEFAULT_LIMITS,
    activeMs: now - turn.startedAt,
    attempts: failures.map((each) => ({ failure: each })),
    cancelled: false,
    extendedAfter: 0,
  })
  return step.attempt
    ? { sendBack: true, turn: { ...turn, failures } }
    : { sendBack: false, reason: `limit reached: ${step.reason}` }
}

export function readTurn(file: string): Turn | undefined {
  try {
    const json: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return turnRecord.parse(json)
  } catch {
    return undefined
  }
}

export const saveTurn = (file: string, turn: Turn): void => writeFileSync(file, JSON.stringify(turn), { mode: 0o600 })

export const endTurn = (file: string): void => rmSync(file, { force: true })
