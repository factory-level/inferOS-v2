import { expect, it } from 'vitest'
import { RULES } from '../../libs/decision-trace/index.ts'
import { checkInvariants, type Subject } from './invariants.ts'
import { REAL, subjects } from './subjects.ts'

async function failuresOf(name: string): Promise<string[]> {
  const subject: Subject | undefined = subjects[name]
  if (subject === undefined) throw new Error(`no subject is called ${name}`)
  const results = await checkInvariants(subject)
  expect(results).toHaveLength(18)
  return results.filter(({ failure }) => failure !== undefined).map(({ name: checked }) => checked.split(':')[0] ?? '')
}

const onBoth = (names: readonly string[]) => ['memory', 'sqlite'].flatMap((store) => names.map((name) => `${name} on ${store}`))

it('passes on the real drafts', async () => {
  expect(await failuresOf(REAL)).toEqual([])
})

it('notices every fault when nothing guards the implementation', async () => {
  // `load.read` is not a rule that a save can break.
  const rules = RULES.filter((rule) => rule !== 'load.read')
  expect((await failuresOf('bad-unguarded')).toSorted()).toEqual(onBoth(rules).toSorted())
})

it('notices a trace that records the request', async () => {
  expect(await failuresOf('bad-leaky-trace')).toEqual(onBoth(['private data']))
})
