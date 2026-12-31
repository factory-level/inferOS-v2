# Verification

Law 11, `inferOS-workflow-11-one-pipeline`: hooks, people and CI run the same checks, and a check
that did not run is never a pass.

> Status: written, not yet run. Still open: the checks marked "waiting", and the hooks in both
> clients' settings.

## Run it

```sh
node inferOS/tooling/verify/gitleaks.ts                # once: installs the pinned secret scanner
node inferOS/tooling/duplicates/src/cli.ts download    # once: fetches the duplicate model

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

In a throwaway clone of the last commit, this runs all checks on the clean code. It then plants one
mistake at a time and requires a red result that names the right check and place.

## Hooks

Both clients call [`hook.ts`](../tooling/verify/hook.ts) after an edit or a shell command, and when a
turn ends. It looks at the Git state, not at what the tool says it changed, so an edit made through
the shell counts too.

- **After an edit**, a violation or a missing verdict goes straight back to the agent.
- **At the end of a turn**, the agent is sent back once. If the checks are still red after that, it
  stops and you are told, so the hook cannot cause an endless loop. The attempt and time limits of
  law 12 apply to the task as a whole.

Hooks are quick feedback, not the gate. They can be switched off, and Codex skips a hook until you
approve it with `/hooks`. CI does not depend on them.

## What gets published

CI shows a summary on the run and keeps the JSON report as the `inferos-checks` artifact: status, exit
code, time and rule ID per check, the commit, and up to 20 lines per check that name a place in the
code. Tokens and home folders are blanked, and raw output is never saved.

## Accepting a finding

A person reviews each entry, which needs a reason in the file or the pull request:

- [`accepted-advisories.json`](../tooling/verify/accepted-advisories.json): a high or critical advisory
  for one package, as `{ "id": "GHSA-…", "package": "…", "reason": "…" }`
- [`accepted-secrets.txt`](../tooling/verify/accepted-secrets.txt): the fingerprint of a harmless match

A new advisory can turn an unrelated change red. That is intended: update the package or accept it.

## GitHub settings this relies on

A maintainer has to set these. Until then the checks report, but cannot stop a merge.

- **Ruleset for `main`:** require a pull request, and the checks `inferOS-workflow-11-one-pipeline`,
  `Lint` and `Build and test`. The last two are upstream's and cover code outside `inferOS/`. Allow no
  bypass.
- **Review of sensitive paths:** `.github/`, `.claude/`, `.codex/` and `inferOS/tooling/`. A pull request
  runs its own copy of the workflow and the checks, so one that weakens them can turn itself green. Only
  a person reading that diff stops it. GitHub does not count the author's own approval.
- **Secret scanning with push protection:** stops a secret before it is public. Our scan finds it after.

There is no `CODEOWNERS` file yet, because it has to name an account or a team with write access.
