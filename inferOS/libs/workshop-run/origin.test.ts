import { expect, it } from 'vitest'
import { loopbackOrigin } from './origin.ts'

it.each([
  ['http://localhost:8810', true, true],
  ['http://127.0.0.1:8800', true, true],
  ['http://[::1]:8801/', false, true],
  ['http://localhost', true, false],
  ['https://localhost:8443', true, false],
  ['https://example.invalid', false, false],
  ['http://localhost:8801/a', false, false],
  ['http://localhost:8801#trial', false, false],
  ['http://person@localhost:8801', false, false],
  ['file:///tmp', false, false],
  ['invalid', false, false],
] as const)('preserves the two local origin contracts for %s', (origin, bridge, journey) => {
  expect(loopbackOrigin(origin, 'bridge')).toBe(bridge)
  expect(loopbackOrigin(origin, 'journey')).toBe(journey)
})
