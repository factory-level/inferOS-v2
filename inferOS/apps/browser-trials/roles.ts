/** The scripted plan of each role. The same seed gives the same plan, and none knows of a planted fault. */
import { createRandom } from '../../libs/replay/index.ts'
import type { ROLES } from '../trial-replay/contract.ts'
import type { Action } from './contract.ts'

export type Role = (typeof ROLES)[number]

const edit: Action = { kind: 'edit' }
const click: Action = { kind: 'accept', via: 'click' }
const keyboard: Action = { kind: 'accept', via: 'keyboard' }
const reload: Action = { kind: 'reload' }
const reconnect: Action = { kind: 'reconnect' }
const leave: Action = { kind: 'leave-and-return' }
const badLink: Action = { kind: 'bad-link' }

export function planFor(role: Role, seed: number, maxActions: number): Action[] {
  const random = createRandom(seed)
  const choose = (items: readonly Action[]): Action => {
    const item = items[random(items.length - 1)]
    if (item === undefined) throw new Error('nothing to choose from')
    return item
  }
  switch (role) {
    case 'directed':
      return [edit, click, reload]
    case 'explorer': {
      // Two different detours that a person might take first, then the change.
      const first = choose([leave, badLink, reconnect, reload])
      const second = choose([leave, badLink, reconnect, reload].filter((action) => action !== first))
      return [first, second, edit, ...(random(1) === 0 ? [reconnect] : []), keyboard, reload]
    }
    case 'randomized': {
      const count = Math.max(0, Math.min(4, maxActions - 3))
      const any = Array.from({ length: count }, () => choose([edit, click, keyboard, reload, leave, reconnect]))
      // Whatever came before, there is a change to accept and a check at the end.
      return [...any, edit, choose([click, keyboard]), reload]
    }
    case 'recovery':
      return [reconnect, edit, { kind: 'accept-and-drop-reply' }, reload, click, reload]
    case 'regression':
      // The neighbors, the sequence that fails when Accept is not connected, then a neighbor again.
      return [badLink, leave, edit, click, reload, leave, reload]
  }
}
