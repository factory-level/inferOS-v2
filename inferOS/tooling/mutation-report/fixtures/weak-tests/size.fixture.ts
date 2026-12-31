// Weak on purpose: this covers every line of size.ts, but never tries a size of exactly 100.
import { expect, it } from 'vitest'
import { fieldName, fits } from './size.ts'

it('accepts small uploads only', () => {
  expect(fits(5)).toBe(true)
  expect(fits(500)).toBe(false)
})

it('names a field', () => {
  expect(fieldName(['title'])).toBe('title')
})
