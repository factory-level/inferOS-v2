/** SCRIPTED answers in place of a page and the API, for the tests. No browser runs, so this proves nothing about the Workshop. */
import { fingerprint } from '../trial-replay/contract.ts'
import type { FixtureState } from '../workshop-journey/observer.ts'
import type { Action, FaultName } from './contract.ts'
import type { Attempt, Driver, Session } from './driver.ts'
import type { Provision } from './session.ts'

const oid = (digit: string) => digit.repeat(40)
export const COMMITS = { candidate: oid('c'), base: oid('b') }

/** Hands out a new made-up workspace for every call and remembers each one. */
export function scriptedProvision() {
  const states: FixtureState[] = []
  const provision: Provision = async ({ build }) => {
    const state: FixtureState = { chatId: 1, pending: false, head: oid('1'), revisions: [{ id: oid('1'), parents: [] }], value: 'before' }
    states.push(state)
    const workspace = `workspace-${String(states.length).padStart(8, '0')}`
    return {
      password: 'synthetic-password',
      manifest: { runId: `attempt-${states.length}`, worktreeId: build, owner: 'owner', workspace, url: 'http://localhost:8790', candidateCommit: COMMITS[build] },
      observer: {
        workspaceIds: async () => [workspace],
        workspace: async () => ({ title: '', messages: [] }),
        fixture: async () => structuredClone(state),
      },
    }
  }
  return { provision, states }
}

/** What a build does with an accepted change. */
export type Behavior = (session: number, commit: string, fault: FaultName) => 'saves' | 'ignores' | 'saves twice'
export const healthyUnlessFaulty: Behavior = (_, __, fault) => fault === 'none' ? 'saves' : 'ignores'

export function scriptedDriver(
  states: readonly FixtureState[], behavior: Behavior = healthyUnlessFaulty, change: (session: Session, attempt: Attempt) => Partial<Session> = () => ({}),
): Driver {
  let sessions = 0
  return {
    async open(attempt, fault) {
      const state = states[Number(attempt.manifest.workspace.slice(-8)) - 1]
      if (!state) throw new Error('no such workspace')
      sessions += 1
      const accepts = behavior(sessions, attempt.manifest.candidateCommit, fault)
      const save = (digit: string) => {
        state.revisions.unshift({ id: oid(digit), parents: [state.head] })
        Object.assign(state, { head: oid(digit), value: 'after', pending: false })
      }
      const perform = async ({ kind }: Action) => {
        if (kind === 'edit') {
          if (state.pending || state.value === 'after') return 'unavailable' as const
          state.pending = true
        }
        if (kind === 'accept' || kind === 'accept-and-drop-reply') {
          if (!state.pending) return 'unavailable' as const
          if (accepts !== 'ignores') save('2')
          if (accepts === 'saves twice') save('3')
        }
        return 'performed' as const
      }
      const session: Session = {
        build: { commit: attempt.manifest.candidateCommit, page: fingerprint(attempt.manifest.worktreeId) }, browser: '1.0', blocked: new Set(), perform,
        inspect: async () => ({
          // A chat shows its own pending change, so the value alone does not show that nothing was saved.
          visible: { value: state.pending || state.value === 'after' ? 'after' : 'before', pending: state.pending },
          persisted: { value: state.value, pending: state.pending, writes: state.revisions.length - 1 },
        }),
        close: async () => {},
      }
      return { ...session, ...change(session, attempt) }
    },
  }
}
