# Saving a draft

The worked example for law 5, deep interfaces (`inferOS-workflow-05-deep-interfaces`).
Saving takes several steps that must happen in order. Callers see one operation.
Other M0 issues build on this contract, so change it only on purpose, here and in
[`contract.ts`](../tooling/deep-interfaces/contract.ts) together.

## Use it

Import from [`domains/drafts/index.ts`](../domains/drafts/index.ts) and nothing else in
that folder.

```ts
const result = await drafts.saveDraft({
  draftId: 'notes',
  expectedRevision: 1, // the revision you edited; 0 creates the draft
  operationKey: 'a-unique-key-for-this-save',
  title: 'Notes',
  body: 'Hello',
})
```

A save returns `{ ok: true, revision }`, or `{ ok: false, error }` with one of these codes.
`loadDraft(draftId)` returns the latest saved draft, or `undefined`.

| `error.code` | Meaning | What to do |
|---|---|---|
| `invalid_payload` | A field is missing, unknown, the wrong type or out of range. `issues` names each one. | Fix the input. |
| `stale_revision` | The draft is at `currentRevision` (0 if it does not exist), not the one you edited. | Reload, reapply the edit and save with a new key. |
| `operation_conflict` | This key already saved something different. | Use a new key. |
| `denied` | This caller may not save this draft. | Get permission, then retry with the same key. |

Limits: IDs and keys are 1 to 128 characters, titles are 1 to 200 and not blank, and
bodies are at most 100,000. Text with half a character in it, such as an emoji cut in two, is
refused. A database would store another character in its place, so two IDs could become one.

## Guarantees

- **All or nothing.** A refused or failed save leaves storage exactly as it was.
- **Safe retries.** Sending the same input again returns the first result without writing
  again, even if the draft has changed since. Keys are shared by all drafts, and only a
  successful save uses one up.
- **Permission comes first.** It is checked on every save, before keys are looked up, so a
  denied caller cannot get the result of an earlier save. Only the payload is checked sooner.
- **Storage failures throw.** The save may or may not have gone through, so retry with the
  same input, including the same key. If the retry is `denied`, keep the key: the first attempt may
  have been saved, and only its own key can tell once access is back.
- **One winner.** When two saves start from the same revision, one succeeds and the other
  gets `stale_revision`.

## Decide who may save

Whoever builds the service must pass `maySave`, a function that gets the draft ID and returns
true or false:

```ts
createSqliteDrafts(db, { maySave: (draftId) => editable.has(draftId) })
```

Leaving it out does not compile. If everyone may save, say so with `maySave: allowAll`, from
`index.ts`. Permission covers saving only: `loadDraft` is not restricted.

**Revoking is not instant.** Accepted on 2026-12-31 for M0.1: permission is checked before the
transaction opens, and a save that passed the check finishes even if access is revoked meanwhile. With
SQLite that can be up to 5 seconds later, while the save waits for the lock. The next save, retries
included, is denied. [What a stricter check needs](decision-trace.md#accepted-permission-can-change-after-the-check).

## Trace it

Both operations take an optional [decision trace](decision-trace.md). The rules above are checked on
every call, traced or not, and a broken one throws `InvariantViolation`.

## Where things are

- `domains/drafts/`
  - `index.ts`: for callers
  - `adapter.ts`: for storage adapters in `infra/`
  - `save.ts`, `types.ts`: private
  - `guard.ts`: private; checks the rules while a save runs
- `infra/drafts/`: the in-memory and SQLite stores
- `apps/draft-fixture/`: two callers, an editor and a batch import
- `tooling/deep-interfaces/contract.ts`: the behavior every implementation must show

To add a store, implement `DraftStore` from `adapter.ts`, then add it to
[`subjects.ts`](../tooling/deep-interfaces/subjects.ts) so the contract runs against it.
A store's `transact` is synchronous, which suits SQLite and Durable Objects. Storage that
can only be reached asynchronously would need a different store interface; callers would
not change.

## Check it

From the repository root. Each command exits 0 for a pass, 1 for a violation and 2 if it
could not run.

```sh
# Do callers stay out of the domain's private files?
node inferOS/tooling/deep-interfaces/check-entry-points.ts
# The same check on a caller that copies the steps: exits 1
node inferOS/tooling/deep-interfaces/check-entry-points.ts inferOS/tooling/deep-interfaces/fixtures/reaches-inside

# Does an implementation keep the contract?
node inferOS/tooling/deep-interfaces/contract-cli.ts memory
node inferOS/tooling/deep-interfaces/contract-cli.ts sqlite
# Broken on purpose: each exits 1
node inferOS/tooling/deep-interfaces/contract-cli.ts bad-ignores-revision
node inferOS/tooling/deep-interfaces/contract-cli.ts bad-accepts-invalid
node inferOS/tooling/deep-interfaces/contract-cli.ts bad-partial-write
node inferOS/tooling/deep-interfaces/contract-cli.ts bad-forgets-key
node inferOS/tooling/deep-interfaces/contract-cli.ts bad-hides-conflict
node inferOS/tooling/deep-interfaces/contract-cli.ts bad-skips-permission
node inferOS/tooling/deep-interfaces/contract-cli.ts bad-replays-before-permission
```

The entry point check reads import statements as text. It does not notice a caller that
rewrites the steps from scratch; law 2, no duplicates, covers that.
