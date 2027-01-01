# Retiring an API

Use `formatMoney` for the synthetic money example. The caller supplies an object with the amount in
whole cents and an optional currency code.

```ts
import { formatMoney } from '../libs/money-fixture/format-money.ts'

formatMoney({ cents: 1250, currency: 'EUR' })
```

The [retirement record](../infra/api-migration/retired/format-price.json) describes the former positional
signature. The retired source and its old callers exist only as text in the [before fixtures](../infra/api-migration/fixtures/before/).
The [after fixtures](../infra/api-migration/fixtures/after/) show the supported calls.

## Reproduce the migration

From the repository root, run the tests and the disposable demonstration.

```sh
pnpm --filter @inferos/core test:run apps/api-migration infra/api-migration libs/money-fixture
node inferOS/apps/api-migration/demo.ts
```

The demo works in a temporary project. It first blocks an ambiguous reference. It then plans and migrates
eight files, removes the retired implementation and one stale example, and compares the callers' output
before and after migration. A second run changes nothing. The demo restores an old call to show the
diagnostic, corrects it, and finishes with an example that cannot be type-checked.

## Check a project

```sh
node inferOS/apps/api-migration/cli.ts check
node inferOS/apps/api-migration/cli.ts plan
```

Both commands are read-only. They are not a check of their own in the verification pipeline. A test runs `check`
on `inferOS/`, so a retired call that comes back fails the pipeline's `tests` check.
`check` reports retired files, imports, and positional calls through retained aliases. It names the
replacement. `plan` lists the files and lines to change, removals, blockers and notes for review.

The default project is `inferOS/`. Add `--project <folder>` to use another project with a `tsconfig.json`.
Relative paths start at the current directory. Each command exits 0 for success, 1 for a blocking finding
and 2 when it cannot reach a verdict.

## Retire a function

1. Write the replacement and its contract tests. This migration supports moving from positional arguments to
   one object argument.
2. Add a record to [retired/](../infra/api-migration/retired/). Give the old and new files and names,
   the new property names in positional order, and any obsolete Markdown examples. The old file may
   export only the retired function.
3. Review the dry run with `plan` in a [clean worktree](agent-worktrees.md). Review the exact list of
   deletions and how to restore them. Changes to upstream or shared APIs, bulk rewrites and deletion need
   human review under the [escalation rules](../../ESCALATION_RULES.md).
4. Use `apply` in place of `plan` for the reviewed migration. It builds a fresh plan from every record,
   combines edits to shared callers and type-checks the proposed tree in memory. Any blocker stops the
   entire batch. A changed caller or deletion candidate also stops the batch before the first write.
5. Compare the old and new behavior with the callers' own tests, rerun `plan` and run `check`. Keep the
   retirement record so future callers get a diagnostic.

## Interpreting results

| Finding | Effect | Next action |
|---|---|---|
| `ambiguous` | Blocks | Review uses as values or types, spread arguments, module values and dynamic imports by hand. |
| `name-conflict`, `other-exports` | Blocks | Rename or move the conflicting export. |
| `not-type-checked` | Blocks | Check the excluded reference by hand or add the file to the project. |
| `outside-project` | Blocks | Ask the owner of the external caller to review it. |
| `generated-file` | Blocks | Update the generator and regenerate the caller. |
| `type-error` | Blocks | Check the proposed names, argument order and replacement type. |
| `retired-api`, `retired-file` | Blocks | Use the named replacement. Inspect a reappearing example before deleting it. |
| `public-name` | Review | Identify other consumers before changing a public export. |
| `old-name-in-text` | Review | Check the comment, string or document for stale guidance. |

## Limits

- TypeScript symbols distinguish aliases, re-exports, shadowed names and unrelated APIs. Comments and
  string values are preserved. Only the listed stale Markdown examples are removed.
- Argument matching is positional. Type checking cannot establish behavioral equivalence.
- Files outside the TypeScript project receive a syntax scan for the retired name and file path. A
  computed module name or an untyped value can conceal a caller. External consumers need separate review.
- The preflight checks precede all writes. The writes themselves are sequential. Keep other editors
  out of the worktree while applying. If interrupted, restore the affected paths from the reviewed
  clean Git revision and run the dry run again.
