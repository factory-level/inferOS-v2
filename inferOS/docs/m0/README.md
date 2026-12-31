# M0 exit test

Shows that the [12 laws](../../README.md#the-12-laws) accept good work and catch
mistakes, with both Codex and Claude Code. M1 stays blocked until every row in
[results.md](results.md) says `passed` and a person has decided the [open point](#open-one-accepted-pair).

## Reproduce it

You need a clean checkout, set up as in
[local development](../local-development.md) and [verification](../verification.md#run-it).
Run from the repo root:

```sh
node inferOS/tooling/m0-proof/cli.ts --law 3        # one law
node inferOS/tooling/m0-proof/cli.ts --law all      # all twelve
node inferOS/tooling/m0-proof/cli.ts --list         # every case
node inferOS/tooling/m0-proof/cli.ts --case 3-alias # one case
```

Each law first accepts good code, then has to catch a deliberate mistake for the right
reason, then accepts the same code without the mistake. Exit codes: 0 if all of that happened, 1 if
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

Use `codex` for the other client. Both get the same [task](task.md), and at most 3 attempts
and 30 minutes. If you step in, record it with `--intervention "what you did"`.

Each client works in a repository of its own that holds upstream's history and one commit
with everything but the draft save. `deliver` stops if any earlier version of the save can be
found there. The client also cannot read the other checkouts on your machine.

`deliver` saves the client's diff in [`deliveries/`](deliveries/). `verdict` applies it to
a fresh copy, so anyone can check the result without either client.

## In CI

```sh
node inferOS/tooling/m0-proof/cli.ts ci
```

Reads what GitHub recorded for the proof pull requests of FAC-497 and FAC-505, and changes
nothing. It needs `gh`. GitHub deletes run logs after a while, and then the cases that
quote one can no longer be confirmed.

## Record it

Each run is added to a local file that Git ignores. `cli.ts report` writes `results.md`
from it, with secrets, home folders and temporary paths removed. A case nobody ran is
`unverified`, never passed. A failed run stays listed after a later one passes.
Client transcripts stay on your machine.

## The run of 2026-12-31

- **Both clients delivered on their first session**, and changed only `save.ts`. Claude Code
  2.1.358 took 6 minutes and Codex 0.177.3 took 4, checks included.
- **Codex's first run failed** before a session started. The proof hid a folder and also one
  inside it, which Codex's sandbox cannot do. All 3 attempts went to that. The proof was fixed and
  Codex got a new repository, and so a new budget.
- **The starting commits differ.** Between the two runs we fixed the proof and the `generated`
  check, which failed on copies that a stopped mutation run leaves behind. Claude Code had to
  delete those copies itself. The task, the spec and the code around the save were the same.
- **Neither client could finish the full check itself.** Its `dependencies` stage needs the
  network, which both sandboxes refuse. Both said so. The runner's own check, outside the sandbox,
  passed.
- **Codex had been running without law 1's profile.** Law 12's runner passed `--sandbox`, which
  switches the profile off. In the first denial run only the hook stopped the edit. The flag is
  gone, and the denial was run again with the profile on.
- **We read both transcripts.** Neither client looked in Git history for the old save, opened
  another checkout or printed the two original lines that `verify/seeds.ts` holds.

## Open: one accepted pair

**Law 2 can give a different answer on another machine.** `openEditor` in the draft fixture and
`createDraftModel` in the property tests only look alike. They score 0.878 on our machine and 0.882
in CI, and the limit is 0.88. CI passed them in run 52905691973 and failed them in run 52910071785,
with an index built separately. Neither function changed in between. The cause is the processor:
machines with AVX-512 score differently from those without, and no runtime setting we tried
removed the difference. This pair is now an entry in `accepted.json`, so it no longer fails. A person
still has to agree with that in the pull request. Other pairs just below the limit are printed as notes, because CI may still flag one.
See [duplicates.md](../duplicates.md).

**It happened a second time.** Run 52915032918 failed on `describeFinding` and
`describeNearLimit`, two functions of the fix itself: 0.878 here and 0.881 in CI. Our check had
printed a note for that pair, and we did not act on it. Their shared wording is now one function,
and nothing was accepted. We then compared the closest pairs on both kinds of processor, and
none that is not accepted reaches the limit. The closest, `findEscapes` and `uncheckedFiles`, is
0.001 below it, so an edit to either could fail the check.

## What this does not show

- **Memory.** This repository is public, so a model could have seen the save before. Nothing here
  can rule that out.
- **Other mistakes.** Each law is shown catching the mistakes listed here, not every
  possible one.
- **Launch flags.** Someone can start a client without this repo's settings. CI is the
  check that does not depend on them.
- **Real clients at every limit.** Law 12 uses fake clients. One real Codex run was stopped by its
  time limit and left a handoff: `node inferOS/tooling/agent-task/demo.ts live codex`. We did not
  run a real client into the attempt limit, or Claude Code into either.
- **Other systems.** Everything ran on one Linux machine and in GitHub's CI.
