# Strict types

Law 10, `inferOS-workflow-10-strict-types`: wrong signatures fail the build, and
data from outside is validated before use.

## Check

```sh
node inferOS/tooling/strict-types/cli.ts
```

Run it from the repo root. It exits 0 when clean, 1 on a violation and 2 when it
could not reach a verdict, which is not a pass. It needs installed dependencies
and the commit in `upstream.json`, so CI has to fetch that commit.

It covers all of `inferOS/`, tests included, and fails on:

- comments that silence the compiler or linter: `@ts-ignore`, `@ts-expect-error`,
  `@ts-nocheck`, `eslint-disable`, `oxlint-disable`
- `any`, casts other than `as const`, non-null `!` and `declare`
- an `any` value used as if its type were known, such as
  `const user: User = JSON.parse(text)`
- a call that returns whatever type it is told to, such as `storage.get<User>(key)`
- a source file the build leaves out, or a strict setting switched off
- a change to upstream's `tsconfig` files

A hand-written type guard (`value is User`) is allowed, because it has a check in
it. Nothing verifies that the check is right, so prefer a schema.

## Data from outside

Model output, API responses and stored records start as `unknown`. Validate them
with a zod schema in `infra/`, before any write:

```ts
const value: unknown = JSON.parse(text)
const result = schema.safeParse(value)
```

Use an upstream schema if one fits. RPC interfaces use upstream's `@validateRpc()`
instead. [`save-reminder.ts`](../infra/boundary-fixture/save-reminder.ts) is a
complete example.

## Exceptions

Fix the type first. If that is impossible, add an entry to
[`exceptions.json`](../tooling/strict-types/exceptions.json) for a human to review:

```json
{ "file": "inferOS/…", "rule": "type-assertion", "code": "the trimmed source line", "reason": "why it is safe" }
```

One entry covers one finding. It stops matching when the line changes, and an
entry that matches nothing fails the check.

## Type fixtures

[`fixtures/`](../tooling/strict-types/fixtures/) holds code that must not compile.
Each wrong line ends with `// expect TS1234`, and the test requires exactly those
errors.
