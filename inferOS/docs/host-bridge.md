# Host bridge

The host bridge lets one Workshop run use a client installed on the developer's machine, such as Codex or
Claude Code. The code is in [`apps/host-bridge`](../apps/host-bridge/index.ts). (FAC-563)

The examples here use a scripted client and the version 1 protocol in memory. The separate
[counter demo](host-demo.md) connects this bridge to local Workshop through its CLI and can use
the installed Codex or Claude Code client. The diagram below describes the intended boundary.
No new kernel endpoint or deployed transport is installed.

## Run it

It needs no client, account or network. Exit 0 means each demo ended as documented, 1 that one did not and
2 that it could not run.

```sh
node inferOS/apps/host-bridge/cli.ts             # all of them
node inferOS/apps/host-bridge/cli.ts reconnect   # one
pnpm --filter @inferos/core test:run apps/host-bridge
```

| Demo | Shows |
|---|---|
| `success` | a permitted tool runs once |
| `refusal` | the Workshop refuses one tool, and the host refuses one that was never offered |
| `decision` | a tool waits for a person, then a new run resumes the session |
| `revoked` | access is withdrawn mid-stream from a client that ignores the interrupt |
| `stale` | a newer run was approved for the worktree |
| `cancelled` | the person stops the run |
| `missing-provider` | Codex is missing, and Claude is not used instead |
| `reconnect` | the answer to a tool call is lost, and the tool still runs once |
| `disabled` | no bridge can be made outside local development |

The output names each message and leaves out prompts, texts, inputs and results.

## Process boundary

```text
 Worker (workerd)                          Host process (Node)
┌───────────────────────────────┐         ┌──────────────────────────────────┐
│ Workshop kernel               │ commands│ createHostBridge                 │
│   chat turn, user identity    │────────>│   environment, approval, binding │
│ createWorkshopRun             │         │   one run, its events, its stop  │
│   ProductTools                │<────────│ HostClientAdapter                │
│     └ Gatekeepers, approvals  │  events │   └ official client, own login   │
└───────────────────────────────┘         └──────────────────────────────────┘
```

Tools run on the left. The client on the right can only ask for them. No message names a command, a file or a
credential for the host.

## Rules

- **Local only.** `createHostBridge` throws unless the environment is `development` or `test`, and an origin
  must be a loopback address. Nothing in `packages/` imports this code.
- **Approved first.** The developer's launcher calls `access.approve({ binding, tools })`. No message can do
  that. The Workshop can use an approval, never make or widen one.
- **Exact binding.** Every message repeats `origin`, `owner`, `workspace`, `worktreeId`, `runId`,
  `sessionRef`, `provider`, `model` and `effort`. Any difference is refused.
- **One run per worktree.** Approving a new one stops the earlier one and makes its messages stale. A run ID
  is used once.
- **Sessions stay put.** One can be resumed only by the same person, worktree and provider, and only while
  the host process that saw it is running.
- **No fallback.** A missing client, a signed-out client, an API-key login or an unknown model ends the run.
- **A stop is final.** After a cancellation, a revocation or a disconnection, nothing more from the client is
  passed on and its tool calls are refused. An action that already took effect is not undone.

`OUTCOMES` and `REFUSALS` in [`protocol.ts`](../apps/host-bridge/protocol.ts) list every ending, with what the
person can do next. Only the code is sent.

## Reconnecting

- Events are numbered from 1. `run.attach` names the last one received, and the host sends the rest.
- The host also repeats each call that has no answer. The Workshop keeps its answers by call ID, so it sends
  the first one again instead of running the tool twice.
- A repeated `run.start` attaches to the run it began.
- After 30 seconds without a connection, both ends stop with `disconnected`.

Both ends keep this in memory. If either process restarts, the run is over.

## Add a provider

Implement `HostClientAdapter` from [`adapter.ts`](../apps/host-bridge/adapter.ts) and pass it in `adapters`.

| Member | Duty |
|---|---|
| `describe` | report whether the client is installed, its login type and its models, without starting a turn |
| `start`, `resume` | begin a turn with the given model, effort, prompt and tools |
| `events` | `session` first, then `text`, then `completed` or `failed` |
| `callTool` | the only route for a tool call |
| `interrupt` | settle once the client has stopped working |

The bridge cannot verify these, so each provider needs its own proof:

- Set `hostToolsDisabled` only if the client's own shell, file, network and extension tools are off.
- Start the client without API-key variables, and report the login it really uses.
- Leave the login with the client. Never read, copy or log it.
- Keep error details on the host and send `failed`.
- Join small pieces of text. A run has room for 10,000 events.

Test an adapter against [stand-ins for both clients](../infra/host-clients/client-double-program.ts). They are
real child processes, found through a `PATH` that holds nothing else, so no installed client, account or network
is used. They copy the message shapes that the adapters expect. They cannot show that an installed client still sends them.

## How it fits the kernel

No upstream file has changed. These are the places that a later change would use:

| Kernel today | Bridge |
|---|---|
| `Overseer.#runAgentTurnWithContext()` awaits `runAgent()` | await `createWorkshopRun().result` instead |
| `cancelAgent()` aborts the turn's `cancelController` | call `run.cancel()` |
| `emitChatStreamEvent()` and stored chat messages | fed from `onEvent` |
| the tools that `runAgentPass()` builds | `ProductTools.definitions` and `ProductTools.call` |
| an action with `awaitDecision` ends the turn | `awaiting_decision` ends the run |
| approval starts a fresh turn | a new run with the earlier `sessionRef` |
| `WORKSHOP_ENVIRONMENT` | `environment` |

A sketch of that turn. `kernelTools`, `store` and `transport` do not exist yet:

```ts
const run = createWorkshopRun({ binding, prompt, tools: kernelTools, onEvent: store, newId: () => crypto.randomUUID() })
controller.signal.addEventListener('abort', () => run.cancel(), { once: true })
transport.onOpen((send) => run.connected(send))
transport.onMessage((text) => run.receive(text))
transport.onClose(() => run.disconnected())
const result = await run.result
```

`ModelHandle.stream` is the wrong place. It returns one model response and the kernel runs the tools, but an
official client runs its own loop.

### To decide first

These need a person, through [FAC-534](https://linear.app/factorylevel/issue/FAC-534):

- **The kernel edit.** `workshop-backend` exports nothing, and its tools are built inside `runAgentPass()`.
- **The transport.** It must prove who is connecting, because `connect(peer, …)` trusts `peer`. It must also
  keep generated Gadgets and other local pages out.
- **Restarts.** The kernel can restart mid-turn. Call IDs and answers must then be stored before a tool runs,
  or a repeated call could act twice.
- **History.** The client keeps its own session, while the kernel rebuilds its history each turn. Someone has
  to decide which one counts after an edit or a compaction.
