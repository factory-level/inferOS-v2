import { describe, expect, it } from 'vitest'
import { compare, describeFinding, type Comparison, type Observation, type Participant } from './compare.ts'

const right: Observation = { reply: 'yes', state: ['a'], effects: 1 }
const closed: string[] = []
/** Shows the same thing after every step. */
const showing = (observation: Observation, name = 'any') => (): Participant<string> =>
  ({ act: async () => observation, close: () => void closed.push(name) })
const reference = { open: showing(right, 'reference'), comparable: (observation: Observation) => observation }

it('finds nothing when all agree', async () => {
  expect(await compare({ implementations: { a: showing(right), b: showing({ ...right }) }, reference }, ['go'])).toBeUndefined()
})

describe.each(['reply', 'state', 'effects'] as const)('a wrong %s', (part) => {
  const wrong = { ...right, [part]: 'wrong' }

  it('in one implementation is a difference, and names both', async () => {
    const found = await compare({ implementations: { a: showing(right), b: showing(wrong) }, reference }, ['go'])
    expect(found).toEqual({ verdict: 'implementations-differ', step: 1, part, seen: { a: right[part], b: 'wrong' } })
  })

  it('in every implementation is a shared mistake, and shows the right answer', async () => {
    const found = await compare({ implementations: { a: showing(wrong), b: showing(wrong) }, reference }, ['go'])
    expect(found).toEqual({ verdict: 'shared-wrong-answer', step: 1, part, seen: { a: 'wrong', b: 'wrong', reference: right[part] } })
  })
})

it('cannot see a shared mistake without a reference', async () => {
  const wrong = showing({ ...right, reply: 'no' })
  expect(await compare({ implementations: { a: wrong, b: wrong } }, ['go'])).toBeUndefined()
})

it('leaves out what the reference cannot know only when comparing with the reference', async () => {
  const comparable = (observation: Observation) => ({ ...observation, effects: 1 })
  const loud = { ...right, effects: 'details' }
  const comparison = (b: Observation): Comparison<string> =>
    ({ implementations: { a: showing(loud), b: showing(b) }, reference: { ...reference, comparable } })
  expect(await compare(comparison(loud), ['go'])).toBeUndefined()
  expect((await compare(comparison({ ...loud, effects: 'others' }), ['go']))?.verdict).toBe('implementations-differ')
})

it('stops at the first step that differs', async () => {
  const counting = (wrongAt: number) => (): Participant<string> => {
    let step = 0
    return { act: async () => ({ ...right, reply: (step += 1) === wrongAt }), close() {} }
  }
  const found = await compare({ implementations: { a: counting(0), b: counting(2) } }, ['one', 'two', 'three'])
  expect(found?.step).toBe(2)
  expect(found && describeFinding(found)).toBe('implementations-differ: reply after step 2\n  a: false\n  b: true')
})

it('has no verdict without steps or without a second implementation', async () => {
  await expect(compare({ implementations: { a: showing(right), b: showing(right) } }, [])).rejects.toThrow('no steps')
  await expect(compare({ implementations: { a: showing(right) }, reference }, ['go'])).rejects.toThrow('at least two')
})

it('closes everything it opened when a participant throws', async () => {
  closed.length = 0
  const failing = (): Participant<string> => ({
    async act() {
      throw new Error('crashed')
    },
    close: () => void closed.push('b'),
  })
  await expect(compare({ implementations: { a: showing(right, 'a'), b: failing }, reference }, ['go'])).rejects.toThrow('crashed')
  expect(closed).toEqual(['a', 'b', 'reference'])
})
