# Retry limits

Law 12, `inferOS-workflow-12-retry-limits`: attempts, time and spend are capped. At
the limit, the agent stops and hands over its diff and errors.

**Only runs started with this command are capped.** A Codex or Claude Code session
you open yourself has no limit from this repo.

## Run a task

Start the task in its own [worktree](agent-worktrees.md), set that up, and run this
there:

```sh
node inferOS/tooling/agent-task/cli.ts run --task fix-dates --client claude \
  --prompt-file task.md -- pnpm --filter @inferos/core test:run libs/dates
```

It runs the check after `--`. If that fails, it starts the client (`claude` or
`codex`) with your prompt and the errors, then runs the check again, until it
passes or a limit is reached. Pass extra client flags with
`--client-arg=<flag>`, once per flag. Codex works under the project's own permission profile,
which needs a [trusted project](agent-permissions.md); without one it can only read.

It exits with 0 if the check passes, 1 if it stopped with a handoff and 2 if it
could not run. The check uses the same codes, so a check that exits with 2 stops
the task without starting a client. A bare `tsc` also exits with 2 for type errors;
run it through a script that follows the codes.

## Limits

- **Attempts:** 3, or `--attempts`. One attempt is one client run.
- **Time:** 30 minutes, or `--minutes`. It covers the client and the checks, not
  the time between runs. A client still running at the limit is killed.
- **Same failure:** it stops when two attempts in a row leave the same failure.
- **Tokens and cost:** no limit unless you set `--max-tokens` or `--max-usd`.

Limits belong to the task name. The record is in the shared Git directory, so a
restart or a discarded worktree keeps the count, and an attempt cut short by a crash
still counts. A different task name is a new budget.

Ctrl-C cancels the task for good. To go on after any limit, a person adds budget,
and the reason is recorded:

```sh
node inferOS/tooling/agent-task/cli.ts extend --task fix-dates --attempts 1 --reason 'the spec was wrong'
```

A client started by this command cannot run `run` or `extend`. That prevents
accidents; it is not a security boundary.

## When usage is unknown

- **Claude Code** reports tokens and an estimated cost when it finishes. With
  `--max-usd` it also gets the rest of the budget as its own limit.
- **Codex** reports tokens when a turn finishes, and never a cost, so `--max-usd`
  cannot stop it.
- **Neither** reports anything when it is killed.

Token counts include cached input, so they are high even for small tasks. In a live
run on 2026-12-30, a one-word edit counted about 245,000 tokens with Claude Code
2.1.358 and 31,000 with Codex 0.177.3. Neither figure shows how much of a
subscription's allowance was used.

Token limits are checked between attempts, so one attempt can go over. Missing
usage is recorded as unknown, never as zero, and does not count towards a limit.
Attempts and time do not depend on the client, so they always apply.

## The handoff

Every unsuccessful stop writes `handoff.md` beside the task record and prints its
path. It has the reason, the next decision, the attempts, the last errors and a
summary of the change. Its length is limited, and common secret formats and your
home folder are removed.

The full change is in `last.patch` next to it. That file is not redacted. Both
stay in the Git directory and are never committed. The worktree is left as it was.

## For other tools

The rules are in [`domains/agent-budget`](../domains/agent-budget/index.ts) and
start nothing themselves, so a hook can use `nextStep` with its own record. The
client gets `INFEROS_AGENT_TASK`, set to the task name. A hook that sees it can let
the client stop, because the check runs again anyway.

## See it work

```sh
node inferOS/tooling/agent-task/demo.ts permanent-failure
node inferOS/tooling/agent-task/demo.ts transient-failure
node inferOS/tooling/agent-task/demo.ts restart
node inferOS/tooling/agent-task/demo.ts cancel
node inferOS/tooling/agent-task/demo.ts handoff
node inferOS/tooling/agent-task/demo.ts live claude   # starts the real client twice
```

Works on Linux and macOS.
