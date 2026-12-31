// Checks for JSON from outside, without zod: the baseline runner starts before dependencies exist.

import { isObject } from './agent-policy/json.ts'

export function readRecord(value: unknown, what: string): Record<string, unknown> {
  if (!isObject(value)) throw new Error(`${what}: expected an object`)
  return value
}

export function readList(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${what}: expected a list`)
  return value.map((item: unknown) => item)
}

export function readString(value: unknown, what: string): string {
  if (typeof value !== 'string') throw new Error(`${what}: expected text`)
  return value
}

export function readCount(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw new Error(`${what}: expected a count`)
  return value
}

export function readOneOf<const Option extends string>(value: unknown, options: readonly Option[], what: string): Option {
  const option = options.find((candidate) => candidate === value)
  if (option === undefined) throw new Error(`${what}: expected one of ${options.join(', ')}`)
  return option
}
