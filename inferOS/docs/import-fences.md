# Import fences and protected files

This is law 03, `inferOS-workflow-03-import-fences`. It has two checks. Both exit with
0 for a pass, 1 for a violation and 2 if they could not run. Only 0 is a pass.

## Imports

The command is in the [development guide](development.md#checks). To watch it pass and
fail on a throwaway repo:

```sh
node inferOS/tooling/import-fences/demo.ts
```

| Code in | May import from the fork | May import from packages |
|---|---|---|
| `libs/` | `libs/` | `zod` |
| `domains/` | `domains/`, `libs/` | `zod` |
| `infra/` | `infra/`, `domains/`, `libs/` | npm, `node:*`, `cloudflare:*`, public upstream exports |
| `apps/` | all four layers | same as `infra/` |
| `tooling/` and config files | anything in `inferOS/` | npm, `node:*`, `@gadgets/scripts` |

- `*.test.ts` files in `libs/` and `domains/` may also use `vitest` and `fast-check`.
- A public upstream export is one listed under `exports` in that package's
  `package.json`. Import it by package name, never by path. `workshop-backend`, the
  kernel, exports nothing.
- Upstream code may not import from `inferOS/`.
- Declare aliases under `imports` in `inferOS/package.json`. They are followed to the
  real file. Other ways to rename a module fail: `tsconfig` paths, linked or renamed
  dependencies and symbolic links.
- In the four layers, a computed import such as `import(name)` fails because nobody can
  tell what it loads.

`pnpm lint:check` reports the same problems in `inferOS/`. A lint-disable comment can
silence lint but not that command.

**Exceptions** go in `inferOS/tooling/import-fences/exceptions.ts`. Each covers one
import in one file and gives a reason. An entry that matches nothing fails, so old
exceptions get removed. There are none today.

## Protected files

```sh
node inferOS/tooling/protected-files/cli.ts --base origin/m0      # check your changes
node inferOS/tooling/protected-files/demo.ts                      # watch it pass and fail
```

The list, with reasons, is in
[`protected.ts`](../tooling/protected-files/protected.ts). It covers agent policy,
checks and CI, dependencies, deployment, key upstream interfaces, acceptance
expectations and generated-file manifests. New `Stryker disable` comments also need
approval, in any source file. Without `--head`, the command also reads changes you have
not committed yet.

Some code needs approval for its effect: access, sign-in, Gatekeepers, locations and
stored data. [`critical.ts`](../tooling/protected-files/critical.ts) lists it, with who is
affected and what a revert cannot undo. It compares paths only, so register each new entry
point there. All of `packages/gatekeeper-*/src` is on the list.

### While an agent is editing

The [agent policy hook](agent-permissions.md) uses the same list before every edit:

- **Agent policy, CI and deployment files:** refused in both clients.
- **Everything else on the list, and new `Stryker disable` comments:** Claude Code asks
  you first, and Codex refuses.
- **Code on the critical list:** the edit goes ahead under the other rules. Only the merge
  waits. When the client ends its turn, or a [task](retry-limits.md) stops, you get one
  request that covers the whole change. It comes again only if a file under review changes.

`node inferOS/tooling/protected-files/hook-demo.ts` shows this without starting a client.

The hook gives early feedback. A script can still write to a file behind its back, so
the CI check decides.

### Approving a change

1. Read the pull request's diff.
2. Add the label `protected-change-approved`. Only a maintainer may do this, never an
   agent.

The check runs again and passes, still listing what was approved. A new push or a
changed base branch ends the approval and removes the label. A pull request from
another fork can't be approved this way; push its branch to this repo first.
[`event.test.ts`](../tooling/protected-files/event.test.ts) proves these rules with
made-up events, so nobody has to label a real pull request to test them.

## What this does not stop

- **A pull request that edits the workflow itself.** GitHub runs a `pull_request`
  workflow from the pull request's own version. An edit to
  `inferOS-workflow-03-import-fences.yml` could keep the job name and replace the check
  with `true`. Loading the checker from the base commit does not help there.
  The setting that closes this is the ruleset rule **Require workflows to pass before
  merging**, which runs the workflow from a branch we choose. GitHub introduced it for
  Enterprise plans, so check that ours has it. If not, read every diff under `.github/`
  before merging, or require a code owner's review from an account agents cannot use.
- **Merging despite a failure.** A failed check blocks a merge only if a ruleset on the
  target branch requires it. Require both `inferOS-workflow-03-import-fences` jobs.
- **An agent with a maintainer's login.** GitHub can't tell the two apart, so such an
  agent could add the label. Law 01 has to deny it that command.
- **Code built to hide an import,** such as `eval`. The check catches mistakes and
  shortcuts, not a determined attacker.
