import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { judgeStop, readTurn, saveTurn, type Turn } from './turn-budget.ts'

const failed = (message: string) => ({ status: 'failed', message }) as const

/** Ends the turn with each message in order. Returns how often the agent was sent back, and why it stopped. */
function play(messages: string[], minutesBetween = 1) {
  let turn: Turn | undefined
  for (const [index, message] of messages.entries()) {
    const judgement = judgeStop(index > 0, turn, failed(message), index * minutesBetween * 60_000)
    if (!judgement.sendBack) return { sentBack: index, reason: judgement.reason }
    turn = judgement.turn
  }
  return { sentBack: messages.length, reason: undefined }
}

it('stops after three attempts, even if each one leaves another failure', () => {
  expect(play(['a', 'b', 'c', 'd', 'e'])).toEqual({ sentBack: 3, reason: 'limit reached: attempts' })
})

it('stops when two attempts in a row leave the same failure', () => {
  expect(play(['a', 'b', 'b', 'b'])).toEqual({ sentBack: 2, reason: 'limit reached: same-failure' })
})

it('sees through timings, which change on every run', () => {
  expect(play(['a', 'b in 1.2 s', 'b in 3.4 s'])).toMatchObject({ sentBack: 2, reason: 'limit reached: same-failure' })
})

it('stops after thirty minutes', () => {
  expect(play(['a', 'b', 'c'], 31)).toEqual({ sentBack: 1, reason: 'limit reached: time' })
})

it('sends the agent back once for a check that could not run', () => {
  const verdict = { status: 'incomplete', message: 'no model' } as const
  expect(judgeStop(false, undefined, verdict, 0)).toMatchObject({ sendBack: true })
  expect(judgeStop(true, { startedAt: 0, failures: [] }, verdict, 1)).toMatchObject({ sendBack: false })
})

it('stops when the record is lost or damaged', () => {
  const folder = mkdtempSync(join(tmpdir(), 'inferos-turn-'))
  try {
    const file = join(folder, 'turn')
    expect(readTurn(file)).toBeUndefined()
    writeFileSync(file, '{"startedAt":')
    expect(judgeStop(true, readTurn(file), failed('a'), 1)).toEqual({
      sendBack: false, reason: 'the attempts so far are unknown',
    })
    saveTurn(file, { startedAt: 5, failures: ['x'] })
    expect(readTurn(file)).toEqual({ startedAt: 5, failures: ['x'] })
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
