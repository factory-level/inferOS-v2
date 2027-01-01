import { describe, expect, it } from 'vitest'
import type { SaveDraftInput } from '../../domains/drafts/index.ts'
import { decisionEvent, outcomeOf } from '../../libs/decision-trace/index.ts'
import { openWorkspace } from './workspace.ts'

type Role = 'owner' | 'reader' | 'writer' | 'unrelated' | 'revoked'
type Action = 'read' | 'list' | 'replay' | 'save' | 'share'

// The owner's decisions, independent of how a session checks a grant. Replay is of the owner's save.
const expected = {
  owner:     { read: true,  list: true,  replay: true,  save: true,  share: true },
  reader:    { read: true,  list: true,  replay: false, save: false, share: false },
  writer:    { read: true,  list: true,  replay: false, save: true,  share: false },
  unrelated: { read: false, list: false, replay: false, save: false, share: false },
  revoked:   { read: false, list: false, replay: false, save: false, share: false },
} satisfies Record<Role, Record<Action, boolean>>

const original: SaveDraftInput = {
  draftId: 'D-17', operationKey: 'op-42', expectedRevision: 0, title: 'title-marker', body: 'body-marker',
}
const { draftId, title, body } = original
const edit = { ...original, operationKey: 'op-43', expectedRevision: 1, body: 'edit-marker' }
const denied = { ok: false, error: { code: 'denied' } }

describe.each(['memory', 'sqlite'] as const)('%s draft access', (adapter) => {
  const rows = Object.entries(expected).map(([role, allowed]) => ({ role, ...allowed }))
  const columns = '$role | read=$read | list=$list | replay=$replay | save=$save | share=$share'
  it.each(rows)(columns, async ({ role, ...allowed }) => {
    const workspace = openWorkspace(adapter, 'account-a')
    try {
      const owner = workspace.session('account-a')
      expect(await owner.saveDraft(original)).toEqual({ ok: true, revision: 1 })
      if (role === 'reader' || role === 'writer') expect(owner.share(draftId, 'account-b', role)).toBe(true)
      if (role === 'revoked') {
        expect(owner.share(draftId, 'account-b', 'writer')).toBe(true)
        expect(owner.share(draftId, 'account-b', null)).toBe(true)
      }

      const account = role === 'owner' ? 'account-a' : 'account-b'
      const caller = workspace.session(account)
      const review = () => workspace.reviewer.forAccount(account)
      const start = review()
      const before = await workspace.snapshot()
      const visible = allowed.read ? { draftId, title, body, revision: 1 } : undefined
      expect(await caller.loadDraft(draftId)).toEqual(visible)
      expect(caller.displayedDraft()).toEqual(visible)
      expect(caller.listDrafts()).toEqual(allowed.list ? [draftId] : [])
      expect(await caller.replay(original)).toEqual(allowed.replay ? { ok: true, revision: 1 } : denied)
      expect(await workspace.snapshot()).toStrictEqual(before)

      expect(await caller.saveDraft(edit)).toEqual(allowed.save ? { ok: true, revision: 2 } : denied)
      const afterSave = await workspace.snapshot()
      if (allowed.save) {
        expect(afterSave.drafts).toHaveLength(1)
        expect(afterSave.receiptIndex).toHaveLength(2)
        if ('operations' in afterSave) expect(afterSave.operations).toHaveLength(2)
        expect(afterSave.grants).toEqual(before.grants)
      } else expect(afterSave).toStrictEqual(before)

      expect(caller.share(draftId, 'account-b', 'writer')).toBe(allowed.share)
      if (allowed.share) {
        expect(await workspace.snapshot()).toStrictEqual({
          ...afterSave, grants: new Map([[draftId, { access: 'writer' }]]),
        })
      } else expect(await workspace.snapshot()).toStrictEqual(afterSave)

      const { audit, traces, dropped } = review()
      expect(dropped).toBe(0)
      expect(audit.slice(start.audit.length)).toEqual(Object.entries(allowed).map(([action, permitted]) => ({
        action,
        status: permitted ? 'succeeded' : 'refused',
        reason: permitted ? (action === 'replay' ? 'replayed' : 'ok') : 'denied',
      })))
      const attempts = traces.slice(start.traces.length)
      const outcomes = attempts.filter(({ event }) => event === 'operation.outcome')
      expect(outcomes.map(({ operation, reason, counters }) => [operation, reason, counters.effects])).toEqual([
        ['draft.load', allowed.read ? 'ok' : 'denied', 0],
        ['draft.save', allowed.replay ? 'replayed' : 'denied', 0],
        ['draft.save', allowed.save ? 'ok' : 'denied', Number(allowed.save)],
      ])
      for (const outcome of outcomes) {
        expect(outcomeOf(attempts, outcome.correlationId)).toBe(outcome.status)
        if (outcome.status === 'refused') expect(outcome.counters).toMatchObject({ writes: 0, effects: 0 })
      }
      expect(attempts.filter(({ event }) => event === 'outcome.visible')).toHaveLength(3)
      for (const event of traces) expect(decisionEvent.safeParse(event).success).toBe(true)
      for (const marker of [account, draftId, title, body, original.operationKey, edit.operationKey, edit.body]) {
        expect(JSON.stringify({ audit, traces })).not.toContain(marker)
      }
      expect(caller).not.toHaveProperty('reviewer')
      expect(caller).not.toHaveProperty('snapshot')
      expect(await owner.loadDraft(draftId)).toEqual({
        draftId, title, body: allowed.save ? edit.body : body, revision: allowed.save ? 2 : 1,
      })
    } finally {
      workspace.close()
    }
  })
})
