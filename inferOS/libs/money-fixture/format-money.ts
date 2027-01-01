export interface Money {
  /** Whole cents. */
  cents: number
  /** An ISO 4217 code. Defaults to USD. */
  currency?: string | undefined
}

/** Formats an amount as text: `formatMoney({ cents: 1250, currency: 'EUR' })` is `EUR 12.50`. */
export function formatMoney({ cents, currency = 'USD' }: Money): string {
  if (!Number.isSafeInteger(cents)) throw new RangeError('cents must be a whole number')
  return `${currency} ${(cents / 100).toFixed(2)}`
}
