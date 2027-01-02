# An isolated Workshop run

One developer can run several copies of InferOS at once, each with its own code, ports and state. This is
the contract that the launcher, the host process and the verifier share (FAC-559). The code is in
[`libs/workshop-run`](../libs/workshop-run/index.ts). It decides what may happen and starts nothing.

**Not built yet:** the launcher, the host process and any real session. The demonstrations are rehearsals
with made-up sessions.

## Run it

From the repo root. It needs Node and no installed packages.

```sh
node inferOS/apps/run-contract/cli.ts demo               # all six, in short
node inferOS/apps/run-contract/cli.ts demo positive      # two runs at once, one reset: exits 0
node inferOS/apps/run-contract/cli.ts demo failure       # a browser check fails: exits 1
node inferOS/apps/run-contract/cli.ts demo corrected     # repaired code passes in a new run: exits 0
node inferOS/apps/run-contract/cli.ts demo unavailable   # no subscription, so no verdict: exits 2
node inferOS/apps/run-contract/cli.ts demo crash         # a crash during a write, then recovery: exits 0
node inferOS/apps/run-contract/cli.ts demo refusals      # wrong run, spent budget and more: exits 0
node inferOS/apps/run-contract/cli.ts example            # a made-up manifest
node inferOS/apps/run-contract/cli.ts check <file>       # 0 valid, 1 invalid, 2 unreadable; - reads stdin
```

`unavailable` and "could not run" both exit with 2. Neither is a pass.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> created: create
  created --> starting: start
  starting --> ready: report-ready, same build
  starting --> crashed: report-crashed
  ready --> crashed: report-crashed
  starting --> stopping: reset
  ready --> stopping: reset
  crashed --> stopping: recover
  created --> stopping: stop or cancel
  starting --> stopping: stop or cancel
  ready --> stopping: stop or cancel
  crashed --> stopping: stop or cancel
  stopping --> created: report-exited after reset or recover, next attempt
  stopping --> stopped: report-exited after stop
  stopping --> cancelled: report-exited after cancel
  stopped --> [*]
  cancelled --> [*]
```

- **Create** reserves the worktree, workspace and ports. It starts nothing.
- **Start** copies developer state for the attempt, then starts the processes.
- **Ready** means that the build named in the manifest answered. Another build is refused.
- **Reset** ends the attempt and prepares the next one. The budget carries on.
- **Stop** and **cancel** are final. A stopped run keeps its verdict; a cancelled one has none.
  Either can replace a reset that is under way.
- **Recover** is a reset after a crash.
- **Stopping** lasts until the launcher reports that every process is gone. Until then the run keeps its ports.

**Writes are never repeated blindly.** After a Gatekeeper call the outcome counts as unknown until the host
process reports it. Until then the run cannot start another attempt or pass, and once it is over no new run
can use its worktree.

## Manifest

```json
{
  "schema": "workshop-run/v1",
  "mode": "dry-run",
  "worktreeId": "demo-a",
  "baseCommit": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "candidateCommit": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "buildFingerprint": "sha256:1111111111111111111111111111111111111111111111111111111111111111",
  "runId": "run-demo01",
  "attemptId": "attempt-1",
  "owner": "dev-synthetic",
  "workspace": "ws-demo-a",
  "ports": { "workshop": 8790, "bridge": 8791 },
  "paths": {
    "durable": "worktrees/demo-a/state",
    "attempt": "runs/run-demo01/attempt-1/state",
    "evidence": "runs/run-demo01/attempt-1/evidence"
  },
  "sessionRef": null,
  "limits": { "attempts": 3, "activeMs": 60000, "tokens": 1000, "costUsd": null },
  "artifacts": [
    { "kind": "browser-check", "path": "runs/run-demo01/attempt-1/evidence/browser-check.json" },
    { "kind": "server-log", "path": "runs/run-demo01/attempt-1/evidence/server.log" }
  ]
}
```

- **Code is fixed.** Another commit or build needs another run.
- **`worktreeId`** is the task name from [agent worktrees](agent-worktrees.md).
- **Paths** are relative to a folder that only the launcher knows, and their layout is fixed.
- **`sessionRef`** is made up by the host process. It is never the client's own session ID.
- **`limits`** cover all attempts together. `null` is no limit. Unknown usage is counted as unknown and does
  not reach a limit, as in [retry limits](retry-limits.md).
- **No secrets.** There is no field for credentials, conversations or settings. Unknown fields are refused,
  and every text field has a narrow form. This cannot tell whether someone hid a secret in a valid name.

## Who owns what

| Resource | Owner | Shared? | Lifetime |
|---|---|---|---|
| Source checkout | developer, or a repair worker while no run uses it | one active run | durable |
| Developer state, `paths.durable` | developer; attempts get a copy | one active run | durable, never deleted here |
| Attempt state, `paths.attempt` | launcher | never | deleted when the attempt ends |
| Evidence, `paths.evidence` | verifier; the launcher adds logs | never | kept |
| Ports, processes, the book of runs | launcher | ports: never | until `report-exited`; the book is durable |
| Client session and its `sessionRef` | host process | never, and never used twice | one attempt |
| Workspace | product session, through Gatekeepers | one active run | the copy ends with the attempt |

**At the same time:** runs with different worktrees, workspaces and ports. **One at a time:** requests to the
book, because two at once could take the same port. An attempt's changes are not copied back to developer state.

## Who may do what

```mermaid
flowchart LR
  dev([Developer]) --> workshop[Workshop copy]
  workshop --> host[Local host process]
  host --> client[Codex or Claude Code<br/>product session]
  client -- call with run, attempt and session --> host
  host -- checked call --> gate[Scoped Gatekeepers]
  gate -- result --> host
  host -- answer --> workshop
  verifier[Browser verifier] -- drives and reports --> workshop
  repair[Repair worker] -- edits --> checkout[(Source checkout)]
  client -. refused .-x checkout
```

| Role | May |
|---|---|
| Developer | create, start, reset, cancel, stop, recover |
| Launcher | report ready, exited, crashed |
| Host process | attach a session; report its end, usage and writes |
| Product session | call Gatekeepers, and nothing else |
| Browser verifier | drive the browser, submit evidence |
| Repair worker | edit a checkout that no run uses |

The table is `PERMISSIONS` in [`lifecycle.ts`](../libs/workshop-run/lifecycle.ts). It is a decision, not a
sandbox. The host process has to start the product session without file or shell access to the checkout, and
Gatekeepers still ask for their own consent.

## Build against it

Both sides import `libs/workshop-run/index.ts` and can be built separately. Whoever keeps the book calls
`apply(book, request)` and gets `{ ok: true, book, effects }` or `{ ok: false, code, detail }`.

**The launcher** keeps the book:

1. Handle one request at a time. Save the new book before carrying out its `effects`, in order.
2. Make each effect safe to repeat, because a crash can come between saving and finishing.
3. Take `by` from the channel a request arrived on, never from the request.
4. After its own restart, check the processes of every run. Send `report-crashed` for a `starting` or `ready`
   run whose processes are gone, and finish a `stopping` one.
5. Validate the saved book and any message from another process. `parseManifest` covers the manifest only.

**The host process** sends requests to the launcher:

1. Send `attach-session` with what the client said about its subscription: `present`, `absent` or `unknown`.
   Use `simulated` only for a made-up session.
2. Send `call-gatekeeper` before every call and go on only if it was accepted. Send `report-writes` after it
   ends, with the number of calls whose outcome is unknown.
3. Send `report-usage` with what was used since the last report, and `null` for what is unknown. Usage arrives
   late, so one call can go over a limit.
4. Carry out `end-session`. Messages that still arrive for the old attempt are refused.

**The verifier** sends one `submit-evidence` for each artifact, naming the build it looked at. A result cannot be
replaced within an attempt.

## Verdicts

`assess(book, runId)` returns `failed` if any artifact failed, otherwise `unavailable` if anything is missing,
otherwise `passed`. Missing can be an artifact, a session, a clean end or the outcome of a write.

`proof` says what kind of session there was. A `dry-run` proves that the steps fit together. Only `live-account`
says that a real subscription worked, and no such run exists yet. A live run refuses a simulated session, and a
dry run refuses a real one. The contract believes what the host process reports.

## Tests

In [`lifecycle.test.ts`](../libs/workshop-run/lifecycle.test.ts), [`manifest.test.ts`](../libs/workshop-run/manifest.test.ts)
and [`run-contract.test.ts`](../apps/run-contract/run-contract.test.ts):

| Case | Expected | Demonstration |
|---|---|---|
| Two concurrent runs | independent; a shared port, worktree or workspace is refused | `positive`, `refusals` |
| Mismatched run, attempt or owner | `run_not_found`, `attempt_mismatch`, `owner_mismatch` | `refusals` |
| Stopped session | `session_stopped` | `refusals` |
| Absent or unknown subscription | `subscription_absent`, `subscription_unknown`; verdict `unavailable` | `unavailable` |
| Exhausted budget | `budget_exhausted`, also after a reset; stopping still works | `refusals` |
| Unavailable evidence | `unavailable`, never `passed` | `unavailable` |
| Crash during a write | no new start until the write is accounted for | `crash` |
| Product session edits the checkout | `not_permitted` | `refusals` |
| Dry run presented as live | `proof_mismatch` | none |

A real launcher, host process or client needs its own tests, with two real processes and real ports.

## Changes outside `inferOS/`

The contract needs none. Later work might, and [extension points](extension-points.md) come first:

| Change | Where | What it needs |
|---|---|---|
| Launcher, host process, verifier | `inferOS/apps`, `inferOS/infra` | ordinary review |
| Choose where the dev server keeps state | `scripts/`, which has no such option | protected: a person's approval |
| Let Workshop use the host process as a model | `packages/workshop-backend` | kernel review, line by line |
| New calls between Workshop and its clients | `api.ts` or `gatekeeper.ts` in `packages/workshop-shared/src/` | protected interface |
| A Gatekeeper for the host process | `packages/gatekeeper-*`, found through a `GATEKEEPER_*` binding | grant and dependency review; Worker config is protected |
| A client SDK or any other package | `package.json`, lockfile | [curated library](curated-libraries.md) and dependency review |

The [escalation rules](../../ESCALATION_RULES.md) decide each of these. The Ollama proof in FAC-508 stays
separate: a local model needs no host process, subscription or run manifest, and nothing here may become a
condition for it.

## Decisions for the maintainer

These are the choices this contract makes. None has been signed off.

1. One active run per worktree, because the dev server keeps its state inside the checkout.
2. An attempt's changes are never copied back to developer state. Keeping some needs its own operation.
3. New code means a new run, so a failed verdict stays on record.
4. An unknown write blocks the worktree until somebody finds out what happened.
5. Unknown usage does not stop a run. A stricter rule would stop Codex whenever a cost limit is set.

## Known gaps

- **State location.** The dev server writes to `packages/*/.wrangler/state`. Until that can be changed, the
  launcher has to copy attempt state in and out of the checkout.
- **Ports.** The manifest names two. Whether the dev server opens others has not been checked.
- **Stored data.** There is no validator for a saved book, so the launcher needs one.
