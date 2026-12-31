import { describe, expect, it } from 'vitest'
import { DEFAULT_LIMITS, nextStep, spend, stableFailureText, type Task } from './index.ts'

function task(changes: Partial<Task> = {}): Task {
  return { limits: DEFAULT_LIMITS, activeMs: 0, attempts: [], cancelled: false, extendedAfter: 0, ...changes }
}

describe('nextStep', () => {
  it('allows an attempt within every limit and says how long is left', () => {
    expect(nextStep(task({ activeMs: 60_000 }))).toEqual({ attempt: true, remainingMs: 29 * 60_000 })
  })

  it('stops at the attempt limit', () => {
    const attempts = [{ failure: 'a' }, { failure: 'b' }, { failure: 'c' }]
    expect(nextStep(task({ attempts }))).toEqual({ attempt: false, reason: 'attempts' })
    expect(nextStep(task({ attempts: attempts.slice(1) })).attempt).toBe(true)
  })

  it('stops exactly when the time is used up', () => {
    expect(nextStep(task({ activeMs: 30 * 60_000 }))).toEqual({ attempt: false, reason: 'time' })
    expect(nextStep(task({ activeMs: 30 * 60_000 - 1 })).attempt).toBe(true)
  })

  it('stops when the same failure comes back, but not when it changes', () => {
    expect(nextStep(task({ attempts: [{ failure: 'a' }, { failure: 'a' }] }))).toEqual({ attempt: false, reason: 'same-failure' })
    expect(nextStep(task({ attempts: [{ failure: 'a' }, { failure: 'b' }] })).attempt).toBe(true)
  })

  it('does not treat attempts without a finished check as the same failure', () => {
    expect(nextStep(task({ attempts: [{}, {}] })).attempt).toBe(true)
  })

  it('counts repeated failures again after an extension', () => {
    const limits = { ...DEFAULT_LIMITS, attempts: 5 }
    const attempts = [{ failure: 'a' }, { failure: 'a' }, { failure: 'a' }]
    expect(nextStep(task({ limits, attempts, extendedAfter: 2 })).attempt).toBe(true)
  })

  it('stops on known cost or tokens, and keeps the other limits when usage is missing', () => {
    const limits = { ...DEFAULT_LIMITS, costUsd: 1, tokens: 100 }
    expect(nextStep(task({ limits, attempts: [{ usage: { costUsd: 1 } }] }))).toEqual({ attempt: false, reason: 'cost' })
    expect(nextStep(task({ limits, attempts: [{ usage: { tokens: 100 } }] }))).toEqual({ attempt: false, reason: 'tokens' })
    expect(nextStep(task({ limits, attempts: [{}, {}] })).attempt).toBe(true)
    expect(nextStep(task({ limits, attempts: [{}, {}, {}] }))).toEqual({ attempt: false, reason: 'attempts' })
  })

  it('stops for good once cancelled', () => {
    expect(nextStep(task({ cancelled: true }))).toEqual({ attempt: false, reason: 'cancelled' })
  })
})

it('reports missing usage as unknown instead of zero', () => {
  expect(spend([{ usage: { tokens: 40 } }, {}, { usage: { costUsd: 1 } }], 'tokens')).toEqual({ known: 40, unknownAttempts: 2 })
})

describe('stableFailureText', () => {
  it('ignores colours, times and durations', () => {
    const first = '\u001B[31mFAIL\u001B[0m at 2026-01-02T03:04:05.678Z in 12ms\n Start 10:11:12'
    const second = 'FAIL at 2027-02-03T04:05:06Z in 3.5s  \n Start 01:02:03\n'
    expect(stableFailureText(first)).toBe(stableFailureText(second))
  })

  it('keeps numbers that describe the failure', () => {
    expect(stableFailureText('expected 3, got 4')).not.toBe(stableFailureText('expected 3, got 5'))
  })
})
