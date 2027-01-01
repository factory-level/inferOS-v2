/** Which runs the developer approved on this machine. The Workshop can use an approval but not make one. */
import { z } from 'zod'
import { type Binding, bindingSchema, type Refusal, sameBinding, toolDefinition } from './protocol.ts'

/** Who is at the other end, as the transport established it. Never taken from a message. */
export type Peer = Readonly<Pick<Binding, 'origin' | 'owner'>>
export type Ending = 'permission_revoked' | 'superseded'

const approval = z.strictObject({ binding: bindingSchema, tools: z.array(toolDefinition.shape.name) })
export type ApprovalRequest = z.infer<typeof approval>

interface Approval extends ApprovalRequest {
  ended: Ending | undefined
  watchers: ((ending: Ending) => void)[]
}

const WORKTREE = ['origin', 'owner', 'workspace', 'worktreeId'] as const
const SESSION = [...WORKTREE, 'provider'] as const
const agree = (fields: readonly (keyof Binding)[], a: Binding, b: Binding) => fields.every((field) => a[field] === b[field])

/** Kept in memory only, so closing the host process withdraws everything. */
export function createAccess() {
  const approvals = new Map<string, Approval>()
  const sessions = new Map<string, Binding>()

  const end = (target: Approval, ending: Ending) => {
    if (target.ended) return
    target.ended = ending
    for (const notify of target.watchers.splice(0)) notify(ending)
  }

  return {
    /** For the developer's own launcher. Replaces the worktree's earlier run. Returns the way to revoke it. */
    approve(request: ApprovalRequest): () => void {
      const granted: Approval = { ...approval.parse(request), ended: undefined, watchers: [] }
      const { runId } = granted.binding
      if (approvals.has(runId)) throw new Error(`${runId} was approved before. Use a new run ID.`)
      for (const earlier of approvals.values()) {
        if (agree(WORKTREE, earlier.binding, granted.binding)) end(earlier, 'superseded')
      }
      approvals.set(runId, granted)
      return () => end(granted, 'permission_revoked')
    },
    /** Undefined when this peer may act on exactly this binding now. */
    check(peer: Peer, binding: Binding): Refusal | undefined {
      if (peer.origin !== binding.origin || peer.owner !== binding.owner) return 'binding_mismatch'
      const found = approvals.get(binding.runId)
      if (!found) return 'not_approved'
      if (!sameBinding(found.binding, binding)) return 'binding_mismatch'
      if (found.ended === 'superseded') return 'stale_binding'
      return found.ended
    },
    mayUse: (runId: string, tool: string) => approvals.get(runId)?.tools.includes(tool) ?? false,
    /** Calls back at once when the approval ends. */
    watch(runId: string, notify: (ending: Ending) => void) {
      approvals.get(runId)?.watchers.push(notify)
    },
    rememberSession: (sessionRef: string, binding: Binding) => void sessions.set(sessionRef, binding),
    /** A session stays with the person, worktree and provider it began with. */
    mayResume(binding: Binding): boolean {
      if (binding.sessionRef === null) return true
      const began = sessions.get(binding.sessionRef)
      return began !== undefined && agree(SESSION, began, binding)
    },
  }
}

export type Access = ReturnType<typeof createAccess>
