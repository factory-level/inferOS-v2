import { expect, it } from 'vitest'
import { createAgenda, createIds, createRandom, createVirtualClock, findDivergence, shrink } from './index.ts'

it('moves the clock only forward', () => {
  const clock = createVirtualClock()
  clock.advanceTo(5)
  clock.advanceTo(5)
  expect(clock.now()).toBe(5)
  expect(() => clock.advanceTo(4)).toThrow('the clock is at 5 and cannot go to 4')
  expect(() => clock.advanceTo(Number.NaN)).toThrow('cannot go to NaN')
})

it('counts IDs up', () => {
  const newId = createIds()
  expect([newId(), newId()]).toEqual(['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'])
})

it('repeats the numbers of a seed, within the range', () => {
  const draw = (seed: number) => {
    const random = createRandom(seed)
    return Array.from({ length: 500 }, () => random(3))
  }
  expect(draw(7)).toEqual(draw(7))
  expect(draw(7)).not.toEqual(draw(8))
  expect(new Set(draw(7))).toEqual(new Set([0, 1, 2, 3]))
})

it('runs work by time, then in the order it was planned', async () => {
  const clock = createVirtualClock()
  const agenda = createAgenda(clock)
  const ran: string[] = []
  const note = (name: string) => () => void ran.push(`${name}@${clock.now()}`)
  agenda.at(20, note('last'))
  agenda.at(10, async () => {
    await Promise.resolve()
    note('first')()
    agenda.at(10, note('added'))
  })
  agenda.at(10, note('second'))
  await agenda.run()
  expect(ran).toEqual(['first@10', 'second@10', 'added@10', 'last@20'])
  expect(() => agenda.at(19, () => {})).toThrow('too late to plan something for 19')
})

it('stops a sequence that never ends', async () => {
  const agenda = createAgenda(createVirtualClock(), 5)
  let runs = 0
  const again = () => {
    runs += 1
    agenda.at(0, again)
  }
  agenda.at(0, again)
  await expect(agenda.run()).rejects.toThrow('still not finished after 5 steps')
  expect(runs).toBe(5)
})

it('finds the first difference', () => {
  expect(findDivergence([{ a: 1 }, { a: 2 }], [{ a: 1 }, { a: 2 }])).toBeUndefined()
  expect(findDivergence([1, 2, 3], [1, 5, 6])).toEqual({ index: 1, expected: 2, actual: 5 })
  expect(findDivergence([1], [1, 2])).toEqual({ index: 1, expected: undefined, actual: 2 })
  expect(findDivergence([1, 2], [1])).toEqual({ index: 1, expected: 2, actual: undefined })
})

it('shrinks to entries that are all needed', async () => {
  const needs = (...wanted: number[]) => async (entries: readonly number[]) => wanted.every((entry) => entries.includes(entry))
  const all = Array.from({ length: 20 }, (_, index) => index)
  expect(await shrink(all, needs(3, 17))).toEqual([3, 17])
  expect(await shrink(all, needs(0))).toEqual([0])
  expect(await shrink([1], needs())).toEqual([])
  await expect(shrink([1], needs(2))).rejects.toThrow('does not fail')
  // 1 can go only once 2 is gone.
  expect(await shrink([1, 2, 3], async (entries) => entries.includes(3) && (entries.includes(1) || !entries.includes(2)))).toEqual([3])
})
