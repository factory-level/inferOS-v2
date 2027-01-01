/** The scripted plan of each role. The same seed gives the same plan. None of them knows of a planted fault. */
import { createRandom } from '../../libs/replay/index.ts'
import type { Action, Fixture, Manifest, Trial } from './contract.ts'

const click = { via: 'click' } as const
const save: Action = { kind: 'save', ...click }
const retry: Action = { kind: 'retry', ...click }
const reload: Action = { kind: 'reload' }

export function planFor({ fixture, pastFailures }: Manifest, { role, seed, budget }: Trial): Action[] {
  const random = createRandom(seed)
  const choose = <T>(items: readonly T[]): T => {
    const item = items[random(items.length - 1)]
    if (item === undefined) throw new Error('nothing to choose from')
    return item
  }
  const fill = (field: 'title' | 'body'): Action => ({ kind: 'fill', field, value: choose(fixture.inputs[field]) })
  const open = (draftId: string): Action => ({ kind: 'select-draft', draftId })
  const otherDrafts = fixture.drafts.map(({ draftId }) => draftId).filter((draftId) => draftId !== fixture.openDraft)

  switch (role) {
    case 'directed':
      return [fill('title'), fill('body'), save, reload]
    case 'explorer': {
      // Things a person might do next, in an order that depends on the seed. Ends on a save and a reload.
      const detours: (() => Action[])[] = [
        () => otherDrafts.slice(0, 1).flatMap((draftId) => [open(draftId), open(fixture.openDraft)]),
        () => [fill('title'), fill('title')],
        () => [fill('body'), reload],
        () => [fill('title'), save, reload],
      ]
      const visited = Array.from({ length: 4 }, () => choose(detours)())
      return [...visited.flat(), fill('body'), fill('title'), { kind: 'save', via: 'keyboard' }, reload]
    }
    case 'randomized':
      return Array.from({ length: budget.maxActions }, () => anyAction(fixture, random, choose, fill))
    case 'recovery':
      return [
        fill('title'), { kind: 'drop-next-reply' }, save, retry, reload,
        { kind: 'restart' }, reload,
        fill('title'), { kind: 'revoke' }, save, { kind: 'grant' }, retry, reload,
      ]
    case 'regression':
      return [
        ...pastFailures.flat(), reload,
        ...otherDrafts.flatMap((draftId) => [open(draftId), fill('title'), save, open(fixture.openDraft), open(draftId)]),
        reload, fill('title'), save, reload,
      ]
  }
}

function anyAction(
  fixture: Fixture, random: (max: number) => number, choose: <T>(items: readonly T[]) => T, fill: (field: 'title' | 'body') => Action,
): Action {
  const via = random(1) === 0 ? 'click' : 'keyboard'
  const options: (() => Action)[] = [
    () => fill('title'), () => fill('body'),
    () => ({ kind: 'save', via }), () => ({ kind: 'save', via }), () => ({ kind: 'retry', via }),
    () => reload, () => ({ kind: 'select-draft', draftId: choose(fixture.drafts).draftId }),
  ]
  return choose(options)()
}
