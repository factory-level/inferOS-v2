/** Two synthetic accounts. Only the fixture host holds the workspace, never a signed-in caller. */
import type { Draft, SaveDraftInput } from '../../domains/drafts/index.ts'
import { createMemorySink } from '../../infra/decision-trace/sinks.ts'
import { openStorage, type Adapter } from '../../infra/draft-access/storage.ts'
import { createTracer, type OperationTrace, type Reason } from '../../libs/decision-trace/index.ts'
import { createIds } from '../../libs/replay/index.ts'

type Account = 'account-a' | 'account-b'
type Access = 'reader' | 'writer'
type Action = 'read' | 'save' | 'list' | 'share' | 'replay'

interface AuditEvent {
  action: Action
  status: 'succeeded' | 'refused'
  reason: Reason
}

/** The reviewer receives decisions and domain traces, with no request fields or account identifiers. */
function createJournal(newId: () => string) {
  const sink = createMemorySink()
  const tracer = createTracer({ newId, now: () => 0, sink })
  const audit: AuditEvent[] = []
  return {
    tracer,
    record(action: Action, result: Reason, trace?: OperationTrace) {
      const outcome = trace && sink.events.findLast((event) =>
        event.correlationId === trace.correlationId && event.event === 'operation.outcome')
      const reason = result === 'ok' && outcome?.reason === 'replayed' ? 'replayed' : result
      const status = reason === 'ok' || reason === 'replayed' ? 'succeeded' : 'refused'
      audit.push({ action, status, reason })
      trace?.visible(status, reason)
    },
    review: () => structuredClone({ audit, traces: sink.events, dropped: tracer.dropped() }),
  }
}

/** A workspace has one fixed owner. Each grant applies to the other account and to one draft. */
export function openWorkspace(adapter: Adapter, owner: Account) {
  const storage = openStorage(adapter)
  const peer = owner === 'account-a' ? 'account-b' : 'account-a'
  const grants = new Map<string, { access: Access }>()
  const newId = createIds()
  const journals = { 'account-a': createJournal(newId), 'account-b': createJournal(newId) }

  function session(account: Account) {
    const { record, tracer } = journals[account]
    const owns = account === owner
    const accessTo = (id: string) => owns ? 'owner' : grants.get(id)
    const maySave = (id: string) => owns || grants.get(id)?.access === 'writer'
    // Each page remembers its own last read. A revoked grant cannot revive this view on a later grant.
    let page: { draft: Draft; grant: ReturnType<typeof accessTo> } | undefined

    const save = async (action: 'save' | 'replay', input: SaveDraftInput) => {
      const trace = tracer.begin('draft.save')
      const result = await storage.save({ account, input, trace, replay: action === 'replay', maySave })
      record(action, result.ok ? 'ok' : result.error.code, trace)
      return result
    }

    return {
      async loadDraft(draftId: string) {
        const trace = tracer.begin('draft.load')
        const grant = accessTo(draftId)
        if (!grant) {
          page = undefined
          trace.report([{
            step: 'outcome', rule: 'refusal.no_write', status: 'refused', reason: 'denied', latencyMs: 0,
            counters: { reads: 0, writes: 0, queries: 0, effects: 0 },
          }])
          record('read', 'denied', trace)
          return undefined
        }
        const draft = await storage.loadDraft(draftId, trace)
        const current = grant === accessTo(draftId)
        page = current && draft ? { draft: { ...draft }, grant } : undefined
        record('read', current ? 'ok' : 'denied', trace)
        return current ? draft : undefined
      },
      displayedDraft() {
        if (page && page.grant !== accessTo(page.draft.draftId)) page = undefined
        return page && { ...page.draft }
      },
      listDrafts() {
        record('list', owns || grants.size > 0 ? 'ok' : 'denied')
        return owns ? storage.ids() : [...grants.keys()].toSorted()
      },
      saveDraft: (input: SaveDraftInput) => save('save', input),
      replay: (input: SaveDraftInput) => save('replay', input),
      share(draftId: string, recipient: Account, access: Access | null) {
        const allowed = owns && recipient === peer && storage.ids().includes(draftId)
        if (allowed) {
          if (access === null) grants.delete(draftId)
          else grants.set(draftId, { access })
        }
        record('share', allowed ? 'ok' : 'denied')
        return allowed
      },
    }
  }

  return {
    session,
    reviewer: { forAccount: (account: Account) => journals[account].review() },
    snapshot: async () => ({ ...await storage.snapshot(), grants: structuredClone(grants) }),
    close: storage.close,
  }
}
