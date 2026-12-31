# Testing the tests

Law 7, `inferOS-workflow-07-test-the-tests`. The worked example is
[saving a draft](save-draft.md).

- **Examples:** the [drafts contract](../tooling/deep-interfaces/contract.ts), with
  expected values written by hand.
- **Properties:** fast-check sends random saves, retries, bad input and denied saves to each
  store and compares every answer with a [small model](../tooling/test-the-tests/model.ts).
  The model works the answers out a different way and imports only types from the real code.
  It does not inject storage failures; the contract does.
- **Mutations:** Stryker makes small changes to the real code, such as `!==` to `===`, and
  runs the property tests against each. A change that no test notices is a gap.

## Run it

From the repository root. Each command exits 0 for a pass, 1 for a violation and 2 if it
could not run.

```sh
# Look for steps that break the contract
node inferOS/tooling/test-the-tests/cli.ts search memory
# Broken on purpose: prints the seed and the smallest failing steps, the same each time
node inferOS/tooling/test-the-tests/cli.ts search bad-ignores-revision

# Run the saved regressions on every store, then on a broken one
node inferOS/tooling/test-the-tests/cli.ts replay
node inferOS/tooling/test-the-tests/cli.ts replay bad-ignores-revision

# The mutation check, also listing every change that was noticed
node inferOS/tooling/mutation-report/cli.ts --all
# Tests that cover every line and still miss a changed comparison: exits 1
node inferOS/tooling/mutation-report/cli.ts tooling/mutation-report/fixtures/weak-tests/stryker.config.json
```

Properties run with the other tests. Mutation runs are slower, so they are a separate
[check](development.md#checks) and stay out of edit hooks. `FAST_CHECK_SEED=<number>` tries other cases.

## When a property fails

1. Fix the code.
2. Add the seed and the smallest steps to
   [`regressions.ts`](../tooling/test-the-tests/regressions.ts), as `search` printed them.
   `foundOn` names a broken implementation in
   [`subjects.ts`](../tooling/deep-interfaces/subjects.ts), so add one with the same fault
   if there is none. The tests prove that the case fails there and passes on every real store.

If you change how steps are generated, a seed can lead to different steps. Run `search`
again and update the entry.

## When a mutant survives

The report keeps two kinds apart:

- **Survived:** a gap in the tests. Add a test that notices the change.
- **Equivalent:** no caller could ever see the change. Say why, on the line above:

  ```ts
  // Stryker disable next-line StringLiteral: equivalent: the path has one part, so nothing is joined.
  ```

The comment hides every mutant of that kind on the line, not only the one you looked at, so
check them all. A comment without `equivalent:` and a reason fails the check, and law 3
asks a person to review each new one.

## Test something else

Add the files to `mutate` in [`stryker.config.json`](../stryker.config.json) and their tests
to `include` in [`vitest.mutation.config.ts`](../tooling/test-the-tests/vitest.mutation.config.ts).
List files in `mutate`, not patterns: a file that yields no mutants then fails the check and
is not skipped quietly. The report refuses Stryker's own `testFiles`, because with it Stryker
10.3 reports every change to module-level code as survived.
