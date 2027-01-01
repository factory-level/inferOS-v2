# Decision traces

A trace says what was decided about a request and what that changed, without the request itself.
[Saving a draft](save-draft.md) is the worked example. The types are in
[`libs/decision-trace`](../libs/decision-trace/index.ts).

## Use it

```ts
const tracer = createTracer(systemSources(createExportSink('trace.jsonl')))

const trace = tracer.begin('draft.save') // one per attempt; pass the earlier trace to link a retry
const result = await drafts.saveDraft(input, trace)
if (result.ok) trace.visible('succeeded', 'ok') // what the person was shown
```

`systemSources` and the sinks for logs, metrics, files and tests are in
[`infra/decision-trace/sinks.ts`](../infra/decision-trace/sinks.ts). To replay a run, give
`createTracer` your own `now`, `newId` and `sink`.

## Events

This is version 1, `decision-trace/v1`. Other tools read it, so a changed meaning needs a new version.

| Field | Values |
|---|---|
| `event` | `decision.validation`, `decision.permission`, `effect.persistence`, `operation.outcome`, `outcome.visible`, `invariant.failed` |
| `correlationId`, `retryOf` | The attempt, and the attempt it repeats or null. Random, made by the tracer. |
| `sequence` | 1, 2, 3… within one correlation ID |
| `operation` | `draft.save`, `draft.load` |
| `step` | `validation`, `permission`, `persistence`, `outcome`, `visible` |
| `rule` | `input.valid`, `permission.granted`, `save.once`, `replay.same_request`, `refusal.no_write`, `revision.next`, `success.committed`, `load.read` |
| `status` | `succeeded`, `refused`, `failed`, `unknown` |
| `reason` | `ok`, `replayed`, `invalid_payload`, `denied`, `stale_revision`, `operation_conflict`, `permission_error`, `storage_error`, `internal_error`, `invariant`, `no_response` |
| `check` | On `invariant.failed`, the [requirement](requirements/save-draft.json) that was broken. Otherwise null. |
| `latencyMs` | For the step; for `operation.outcome`, the whole call. Null if the clock failed. |
| `counters` | Totals so far, below |

| Counter | Counts |
|---|---|
| `reads`, `writes` | Lookups and writes asked of the store, kept or not |
| `queries` | SQL statements, without `BEGIN` and `COMMIT`. Null when the store cannot say, as in memory. |
| `effects` | Revisions committed. Null when nobody can tell. |

On SQLite, as reads/writes/queries/effects: a save is 2/2/4/1, a retry or conflict 1/0/1/0, a stale save
2/0/2/0, a load 1/0/1/0, and an invalid or denied save 0/0/0/0. A wrapper that builds a new store has to
pass `countQueries` on, or `queries` is null.

One event per status, from synthetic requests:

```jsonl
{"schema":"decision-trace/v1","event":"operation.outcome","correlationId":"00000000-0000-4000-8000-000000000001","retryOf":null,"sequence":4,"operation":"draft.save","step":"outcome","rule":"success.committed","status":"succeeded","reason":"ok","check":null,"latencyMs":3.5,"counters":{"reads":2,"writes":2,"queries":4,"effects":1}}
{"schema":"decision-trace/v1","event":"operation.outcome","correlationId":"00000000-0000-4000-8000-000000000002","retryOf":null,"sequence":3,"operation":"draft.save","step":"outcome","rule":"refusal.no_write","status":"refused","reason":"denied","check":null,"latencyMs":2,"counters":{"reads":0,"writes":0,"queries":0,"effects":0}}
{"schema":"decision-trace/v1","event":"operation.outcome","correlationId":"00000000-0000-4000-8000-000000000003","retryOf":null,"sequence":3,"operation":"draft.save","step":"outcome","rule":"success.committed","status":"failed","reason":"permission_error","check":null,"latencyMs":2,"counters":{"reads":0,"writes":0,"queries":0,"effects":0}}
{"schema":"decision-trace/v1","event":"operation.outcome","correlationId":"00000000-0000-4000-8000-000000000004","retryOf":null,"sequence":4,"operation":"draft.save","step":"outcome","rule":"success.committed","status":"unknown","reason":"storage_error","check":null,"latencyMs":3.5,"counters":{"reads":2,"writes":2,"queries":3,"effects":null}}
```

`failed` means the operation went wrong and kept nothing, unless `effects` says otherwise. `unknown`
means it may have been saved: storage failed or no answer arrived.

## Rules are checked while they run

[`guard.ts`](../domains/drafts/guard.ts) watches the permission, every read and every write. It does not
trust what the implementation reports, and what it stores has to be the text it was given. A bad save throws inside the transaction, so the store rolls it
back, and a success is passed on only if its commit or replay was seen.

It has two limits. It cannot tell when a store breaks its own promise to keep all or nothing; the
[contract](../tooling/deep-interfaces/contract.ts) tests that. If code refuses a save after committing
it, the guard throws and reports `effects: 1`, but cannot undo it.

## No private data

- Every field is a listed word, a measured number or an ID the tracer made. There is no text field, and
  callers cannot supply an ID. An event with anything else is dropped.
- Draft IDs, keys, titles, field names, validation messages and error texts are never recorded.
- Errors still reach the caller as they are. Do not log those.

## When tracing fails

Tracing cannot change a result. Events are handed to the sink after the outcome is settled, and a sink,
clock or ID source that fails is ignored. That leaves gaps:

- **A lost trace is not a success.** A crash during a call loses its whole trace. Read outcomes with
  `outcomeOf`, which answers `unknown` when events are missing or repeated.
- **`tracer.dropped()`** counts events that could not be written. Above 0, the traces are incomplete.
- **Traces are optional.** A call without one is still checked, but leaves no record. `untracedCalls()` on
  the drafts service counts them, and `traceFailures()` counts traces that threw.
- **A sink that blocks** delays the answer, though not the save. The file sink writes synchronously.
- **A failed ID source** gives the ID `00000000-0000-0000-0000-000000000000`. Those traces get mixed up, so
  `outcomeOf` cannot rely on them.

## Accepted: permission can change after the check

Decided on 2026-12-31 for M0.1. `maySave` is asked once, before the transaction opens. A revocation after
that does not stop that save. With SQLite the gap includes waiting for the write lock, up to 5 seconds
(`timeout` in [`sqlite.ts`](../infra/drafts/sqlite.ts)), and then the transaction itself. Every later save,
retries included, is denied.

A strict check would ask again inside `transact`, after the lock is held and before the first read, and
roll back on a no. Revoking would also have to take the same lock, for example by keeping permissions in
the same database. Otherwise access could still be revoked between the second check and the commit.

## Add an operation

Add its words to the lists in `libs/decision-trace/index.ts` and to the tables above. A rule also needs its
step and requirement in `RULE_SOURCES`. Then wrap the implementation the way `guard.ts` does.
