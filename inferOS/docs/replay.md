# Replaying an incident

A replay runs a sanitized list of events again and gets the same decisions, traces and saves every time.
The driver is [`libs/replay`](../libs/replay/index.ts): a virtual clock, counted IDs, seeded chance, an
agenda, the first difference between two runs, and a shrinker. Later tests, such as simulated arrivals,
can use it as it is.

[`apps/draft-replay`](../apps/draft-replay/run.ts) is the worked example. Readings say that something is
`inside` or `outside`, and each change of side that holds saves [a draft](save-draft.md) once. It uses
the real drafts service on made-up storage. There is no geography, no real scheduling and no network.

## Run it

Each command exits 0 for a pass, 1 for a broken rule and 2 if it could not run.

```sh
# Every fixture twice in clean processes, on both stores, then every saved regression
node inferOS/apps/draft-replay/cli.ts check
# One report: decisions, final state, traces and broken rules
node inferOS/apps/draft-replay/cli.ts run inferOS/apps/draft-replay/fixtures/incident.json --store sqlite
# The same with deduplication broken: exits 1
node inferOS/apps/draft-replay/cli.ts run inferOS/apps/draft-replay/fixtures/incident.json --fault new-key-on-retry
# The fewest events that still show it, as a regression file
node inferOS/apps/draft-replay/cli.ts shrink inferOS/apps/draft-replay/fixtures/incident.json --fault new-key-on-retry
```

## The rules

**Order**

1. Readings count in the order they happened (`at`), then by the number in their ID. The order of
   delivery does not matter.
2. A reading waits until nothing earlier can still arrive, which is `latenessMs` after it happened. One
   that is delivered later than that is `late` and ignored. Exactly `latenessMs` is still in time.
3. A change of side counts once it has held for `dwellMs`. Exactly `dwellMs` is enough. Going back sooner
   cancels it.
4. A change of permission applies at once, before anything else at the same moment.

**Deduplication**

1. The first delivery of an event ID counts. The same again is a `duplicate`, and other content under
   the same ID is a `changed_duplicate`. Neither has an effect.
2. Each transition has one operation, numbered in order, and its key is fixed before the first attempt.
3. Progress is stored only after an input is finished. A process that stops after a write and before its
   answer gets the same input again, makes the same operation and gets the first result.
4. Permission is asked on every attempt. After a revocation even a repeat of a finished save is `denied`.
   A transition that was denied is not saved later when permission returns.

## What is checked

[`audit.ts`](../apps/draft-replay/audit.ts) works out the eligible transitions a second way, from the whole
sequence at once. It then requires one committed revision for each permitted transition, none without
permission, equal counts in the traces and in storage, and no broken runtime rule. The tests also run 300
generated sequences.

Four faults are planted, and each has a shrunken [regression](../apps/draft-replay/regressions):
`no-event-dedupe`, `arrival-order`, `new-key-on-retry` and `cached-grant`.

## Add an incident

Write a fixture with made-up IDs. The format takes only IDs, listed words and milliseconds, so a real
record does not fit. Then run `check`. If it finds a fault, fix the code, `shrink` the fixture and keep
the result in `regressions/`.

## Limits

- A stop is simulated at one point: after the commit and before the answer.
- One consumer and one draft. Two consumers at once are not covered.
- Only the SQLite store is really closed and opened again. The memory store stands for a service that
  keeps running.
