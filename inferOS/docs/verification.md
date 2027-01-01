# Verification

Law 11, `inferOS-workflow-11-one-pipeline`: hooks, people and CI run the same checks, and a check
that did not run is never a pass.

## Run it

```sh
node inferOS/tooling/verify/gitleaks.ts                # once: installs the pinned secret scanner
node inferOS/tooling/duplicates/src/cli.ts download    # once: the model of the duplicate check
node inferOS/tooling/duplicates/src/cli.ts index       # once: takes over an hour, can be resumed

make check-fast    # what runs after an edit
make check         # everything, as in CI
```

`make` reports every failure as exit 2. For the real exit code use `pnpm inferos:check`:

- **0**: every required check ran and passed
- **1**: at least one check found a violation
- **2**: no violation, but at least one check has no verdict: it is missing, crashed, was killed, ran
  out of time or could not start

To work on one check, run `node inferOS/tooling/verify/cli.ts stage <id>`. It prints that tool's own
output and is not a verdict on the change. `cli.ts list` names them all.

Changes are measured from the base that `inferOS/tooling/task` recorded, or from where the branch left
`origin/main`. `--base <commit>` overrides it.

## Add a check

1. Give it a Node script that exits 0, 1 or 2 as above. Print one line per violation:
   `path:line rule: message`, without source code or values.
2. Add it to [`stages.ts`](../tooling/verify/stages.ts), and to `stages.test.ts`.
3. Add a mistake it must catch to [`seeds.ts`](../tooling/verify/seeds.ts).

A tool with other exit codes gets an [adapter](../tooling/verify/adapters/).

## Prove it

```sh
node inferOS/tooling/verify/prove.ts                  # every case
node inferOS/tooling/verify/prove.ts --stage types    # one check
```

In a throwaway clone of the last commit, this runs all checks on the clean code. It then plants a
mistake for each check and requires that check, on its own, to block and to name the place. It exits 2
while a check has no planted mistake.

To see both hooks act in a real client, with one short session on your subscription:

```sh
node inferOS/tooling/verify/prove-clients.ts claude    # or codex
```

To try a hook without a client, from the repository root:

```sh
echo '{}' | node inferOS/tooling/verify/hook.ts edit; echo "exit $?"
```

## Hooks

Both clients call [`hook.ts`](../tooling/verify/hook.ts) after an edit or a shell command, and when a
turn ends. It looks at the Git state, not at what the tool says it changed, so an edit made through
the shell counts too.

- **After an edit**, a violation or a missing verdict goes straight back to the agent.
- **At the end of a turn**, the agent is sent back while the checks are red, within the default limits of
  [law 12](retry-limits.md): 3 attempts, 30 minutes, or the same failure twice in a row. A check that
  cannot run is not retried. Then the agent stops and you are told. Your next message starts a new count.
- **When the turn ends with a change that needs approval before merge**, you are also told where to read the
  [request](import-fences.md#while-an-agent-is-editing). It does not send the agent back.
- **Under law 12's runner**, the end-of-turn hook stays out of the way, because the runner checks the
  result and counts the attempts itself.

Hooks are quick feedback, not the gate. They can be switched off, and Codex skips a hook until you
approve it with `/hooks`. CI does not depend on them.

## In CI

- **Our tests** run only in this pipeline's job. `inferOS/vite.config.ts` declares no `test` task, so
  upstream's test jobs and `pnpm test` leave them out. A failing, skipped or missing test blocks.
- **The duplicate index** takes over an hour to build, so `inferOS-workflow-11-duplicate-index` builds it
  after each merge and caches it. Pull requests embed only what is new. Without a cached index the check
  reports that it did not run, which blocks. Start that workflow by hand if the cache is gone.
- **Mutation tests** cover only the files listed in the [registry](critical-domains.md), about 20 seconds
  today. If they pass 5 minutes, move them to a second required job.

## What gets published

CI shows a summary on the run and keeps the JSON report as the `inferos-checks` artifact: status, exit
code, time and rule ID per check, the commit, and up to 20 lines per check that name a place in the
code. Tokens and home folders are blanked, and raw output is never saved.

## Accepting a finding

A person reviews each entry, which needs a reason in the file or the pull request:

- [`accepted-advisories.json`](../tooling/verify/accepted-advisories.json): a high or critical advisory
  for one package, as `{ "id": "GHSA-…", "package": "…", "reason": "…" }`
- [`accepted-secrets.txt`](../tooling/verify/accepted-secrets.txt): the fingerprint of a harmless match

An advisory blocks when the fork adds the vulnerable version. Versions that the pinned upstream commit
already has do not block, because we do not edit those, but every run lists them as notes. They go away
with an [upstream sync](upstream-sync.md).

A new advisory can turn an unrelated change red. That is intended: update the package or accept it.

## GitHub settings this relies on

A maintainer has to set these. Until then the checks report, but cannot stop a merge.

- **Ruleset for `main`:** require a pull request, and the checks `inferOS-workflow-11-one-pipeline`, both
  `inferOS-workflow-03-import-fences` jobs, `Lint` and `Build and test`. The last two are upstream's and
  cover code outside `inferOS/`. Allow no bypass.
- **Review of sensitive paths:** law 03's [protected files](import-fences.md#protected-files) job asks for
  it. It stands apart from this pipeline because a person's label decides it. A pull request still runs its
  own copy of the workflow and the checks, so one that weakens them can turn itself green. Only a person
  reading that diff stops it. GitHub does not count the author's own approval.
- **Secret scanning with push protection:** stops a secret before it is public. Our scan finds it after.

There is no `CODEOWNERS` file yet, because it has to name an account or a team with write access.
