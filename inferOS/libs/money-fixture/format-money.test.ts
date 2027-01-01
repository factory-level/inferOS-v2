import { expect, it } from 'vitest'
import { formatMoney } from './format-money.ts'

it('formats cents with a currency, USD unless given', () => {
  expect(formatMoney({ cents: 1250, currency: 'EUR' })).toBe('EUR 12.50')
  expect(formatMoney({ cents: -5 })).toBe('USD -0.05')
})

it('refuses part of a cent', () => {
  expect(() => formatMoney({ cents: 0.5 })).toThrow('cents must be a whole number')
})
