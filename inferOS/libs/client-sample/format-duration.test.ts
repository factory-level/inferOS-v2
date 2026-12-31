import { describe, expect, it } from 'vitest'
import { formatDuration } from './format-duration.ts'

describe('formatDuration', () => {
  it.each([
    [0, '0s'],
    [45, '45s'],
    [59, '59s'],
  ])('R1: shows %i as %s', (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text)
  })

  it.each([
    [60, '1m 00s'],
    [125, '2m 05s'],
    [3599, '59m 59s'],
  ])('R2: shows %i as %s', (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text)
  })

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('R4: rejects %d', (seconds) => {
    expect(() => formatDuration(seconds)).toThrow(RangeError)
  })
})
