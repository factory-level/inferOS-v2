# Acceptance tests

Law 08, `inferOS-workflow-08-acceptance-tests`: if breaking a requirement would be serious, it
has an ID and a test. Requirements are in [`requirements/`](requirements/), written before the
code that meets them. Each [critical domain](critical-domains.md) has one set. The steps below use
[saving a draft](save-draft.md).

## Check

From the repository root. Exits 0 when every requirement holds, 1 when one is violated and 2 if
it could not run.

```sh
node inferOS/tooling/acceptance/cli.ts                        # every critical domain and implementation
node inferOS/tooling/acceptance/cli.ts bad-forgets-key        # retries save again: exits 1
node inferOS/tooling/acceptance/cli.ts bad-skips-permission   # denied callers can save: exits 1
node inferOS/tooling/acceptance/demo.ts                       # weakens a test in a throwaway clone
```

Each failure names the requirement:

```
FAIL  DRAFT-004 on bad-skips-permission: A caller without permission changes nothing … Reason: …
```

## Add or change a requirement

1. Add it to [`requirements/save-draft.json`](requirements/save-draft.json) with the next free ID,
   a one-sentence statement and an example. Never reuse an ID.
2. Add a test with that ID to [`save-draft.ts`](../tooling/acceptance/save-draft.ts). Write the
   expected answers by hand, and import only types from the code under test.
3. Add a broken implementation that violates it to
   [`subjects.ts`](../tooling/deep-interfaces/subjects.ts), and list it in
   [`acceptance.test.ts`](../tooling/acceptance/acceptance.test.ts).

A requirement without a test fails, and so does a test without a requirement.

## Who approves changes

Requirements and their tests are [protected files](import-fences.md). A pull request that changes
them fails until a maintainer adds the `protected-change-approved` label, so a change to the code
cannot quietly bring an easier test with it. That page also lists what the label does not stop.
