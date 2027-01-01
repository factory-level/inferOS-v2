# Workshop counter

Turns a checked `Counter` design into a real Workshop Gadget through the
[Workshop CLI](../../../packages/api-cli/README.md), and reads back what was committed (FAC-567).

```ts
const run = workshopCli(manifest, password) // ../workshop-journey/observer.ts
const counter = openCounter(run, manifest.workspace, chatId)

await counter.apply('create', { title: 'Visit counter', label: 'Add 1', increment: 1, color: 'blue' })
await counter.apply('edit', { title: 'Visit counter', label: 'Add 2', increment: 2, color: 'green' })
await counter.observe() // { gadgetId, head, revisions, design }
counter.revoke()
```

**Before you start.** The workspace needs exactly one chat, made with no agent, and no Gadgets. The
caller owns the server, sign-in, workspace, browser and model calls.

## What each call does

| Call | Effect |
|---|---|
| `apply('create', design)` | Makes one Gadget named `Synthetic counter`, submits its two files and accepts them. |
| `apply('edit', design)` | Replaces `client.js` on the current head and accepts it. |
| `observe()` | Only reads. Works after `revoke()`. |
| `revoke()` | Permanent for this adapter. No further write is sent. |

- **Design.** It must pass `parseCounter` again here: increment 1 to create, 2 to edit. It is stored as
  data in a fixed template, so a model never supplies code.
- **Revisions.** `revisions` counts every commit, including the empty one a new Gadget starts with.
  Expect 2 after the create and 3 after the edit.
- **Proof.** Each change is pinned to the head it was made from. After the accept, new CLI reads must
  find one new commit on that head with the requested design, and nothing pending.
- **Reading back.** `observe()` refuses a Gadget whose `client.js` or `server.js` differs from the
  template at all.

## In the page

An `h1` with the title, an `output` with the count, and a `button` with the label. The count starts
at 0 and lives in the page, so a reload sets it back to 0. The Gadget is what persists.

## Refusals and recovery

`Refused` and `Mismatch` mean the adapter stopped on purpose. `Incomplete` means a read or CLI call
gave no usable answer. An unusable design throws `ClientStopped`.

- **Duplicates.** An action counts as used from its first write, even if the answer is lost. Nothing is
  retried. A request that fails before any write can be made again.
- **After an interruption.** Call `observe()` first. A new adapter decides from stored state: it refuses
  a create if any Gadget exists, and an edit if the counter was already edited.
- **Left half done.** An interruption or a revoke between the submit and the accept leaves the head
  unchanged and the change pending in the chat. Further writes are refused. Use a new workspace.
- **Revoke during an accept.** An accept already sent may still land. `observe()` shows whether it did.

## Test

From the repository root:

```sh
pnpm --filter @inferos/core test:run apps/workshop-counter
```

The tests use a scripted CLI. They do not show that a live Workshop or a host subscription works.
