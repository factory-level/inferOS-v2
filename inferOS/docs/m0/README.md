# M0 exit test

Shows that the [12 laws](../../README.md#the-12-laws) accept good work and catch
mistakes, with both Codex and Claude Code. M1 stays blocked until every row in
[results.md](results.md) says `passed`.

> Status: written, not yet run.

## Reproduce it

You need a clean checkout, set up as in
[local development](../local-development.md) and [verification](../verification.md#run-it).
Run from the repo root:

```sh
node inferOS/tooling/m0-proof/cli.ts law 3        # one law
node inferOS/tooling/m0-proof/cli.ts law all      # all twelve
node inferOS/tooling/m0-proof/cli.ts list         # every case
node inferOS/tooling/m0-proof/cli.ts case 3-alias # one case
```

Each law first accepts good code, then has to catch a deliberate mistake for the right
reason, then accepts the corrected version. Exit codes: 0 if all of that happened, 1 if
something did not, 2 if there is no verdict.

Everything happens in a throwaway clone of your last commit, so no mistake ever touches
your checkout. What is checked and the text each tool must print are in
[`matrix.ts`](../../tooling/m0-proof/matrix.ts).

## With the clients

These use your own Codex and Claude Code logins, without your personal settings.

```sh
node inferOS/tooling/m0-proof/cli.ts live claude      # is it stopped, does it find the rules
node inferOS/tooling/m0-proof/cli.ts deliver claude   # does it write the draft save
node inferOS/tooling/m0-proof/cli.ts verdict claude   # judge that work without the client
```

Use `codex` for the other client. Both get the same [task](task.md) and the same starting
commit: this repo with the draft save taken out. Each has its own worktree and at most 3
attempts and 30 minutes. If you step in, record it with `--intervention "what you did"`.

`deliver` saves the client's diff in [`deliveries/`](deliveries/). `verdict` applies it to
a fresh clone, so anyone can check the result without either client.

## In CI

```sh
node inferOS/tooling/m0-proof/cli.ts ci ci-protected
```

Pushes a branch, opens a draft pull request into `m0` on our fork, waits for CI, then
closes it and deletes the branch. It needs `gh` with write access. The cases are
`ci-clean`, `ci-no-hook` and `ci-protected`.

If it is interrupted, close the pull request and delete the `fac-507-ci-…` branch by hand.

## Record it

Each run is added to a local file that Git ignores. `cli.ts report` writes `results.md`
from it, with secrets, home folders and temporary paths removed. A case nobody ran is
`unverified`, never passed. A failed run stays listed after a later one passes.
Client transcripts stay on your machine.

## What this does not show

- **Memory.** The old implementation is still in Git history. The task tells the clients
  not to look, but only their transcripts show whether they did.
- **Other mistakes.** Each law is shown catching the mistakes listed here, not every
  possible one.
- **Launch flags.** Someone can start a client without this repo's settings. CI is the
  check that does not depend on them.
- **Real clients at the retry limit.** Law 12 uses fake clients here. FAC-506 has a live
  demo: `node inferOS/tooling/agent-task/demo.ts live claude`.
