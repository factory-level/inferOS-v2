# Development guide for people and coding clients

Codex and Claude Code follow this same guide. It covers `inferOS/`. Upstream code
follows the root [AGENTS.md](../../AGENTS.md).

## Start

1. Work in a clean Git worktree on your own branch.
2. Set up the repo with [local development](local-development.md).
3. Read the layout and laws in the [README](../README.md), then the spec for your task.
   A spec is a `SPEC.md` beside the code it describes.
4. Keep edits inside `inferOS/`. If that is not enough, see
   [extension points](extension-points.md).

Before choosing an external library, check [curated libraries](curated-libraries.md).
Use the request there for new dependencies and changes to where a library runs.

## Run Workshop in a worktree

On Linux, start the [local Workshop](workshop-launch.md) from an installed worktree.
Use a separate browser profile per run. The launcher chooses ports and checks the server.

```sh
node inferOS/apps/workshop-launch/cli.ts start
node inferOS/apps/workshop-launch/cli.ts status
node inferOS/apps/workshop-launch/cli.ts list --redact --json
node inferOS/apps/workshop-launch/cli.ts run -- pnpm cf-os api --username dev whoami
node inferOS/apps/workshop-launch/cli.ts stop
```

The CLI read assumes you created the local user `dev` and set its throwaway `CFOS_API_PASSWORD`.
Use the [browser journey](workshop-journey.md) for a disposable account and a recorded save.
Try the [counter demo](host-demo.md) to pick a local agent and check a Gadget after reload.
The [run contract](workshop-run.md) describes permissions and limits for isolated trials.

## Checks

Run these from the repo root. Each exits with 0 only if it passed.

```sh
pnpm --filter @inferos/core test:run          # tests; add a path to run fewer
pnpm exec vp run --no-cache -F @inferos/core build   # types; caching fails in client sandboxes
node inferOS/tooling/strict-types/cli.ts      # no type escapes or unvalidated data
node inferOS/tooling/import-fences/cli.ts     # imports stay inside the layers
pnpm lint:check --quiet                       # lint, errors only
node inferOS/tooling/critical-domains/cli.ts   # every domain is classified and registered
node inferOS/tooling/mutation-report/cli.ts    # property tests notice every change to the code
node inferOS/tooling/check-client-files.ts    # no personal settings, tokens or endpoints
node inferOS/tooling/instructions/check.ts    # short instruction files, working links
```

If a check cannot run, say so. That is not a pass.

Those are enough for a change inside `inferOS/`; CI checks the whole repo on your pull
request. If you changed anything outside `inferOS/`, also run upstream's checks, as the
root `AGENTS.md` asks:

```sh
pnpm lint        # lint, script types, generated configs, build and type checks
pnpm test        # every test, cached
```

## Try a client

The [sample change](../libs/client-sample/SPEC.md) is a small task for proving a
client works here. Make one clean worktree per client from the same commit, set it
up, and start the client at its root:

```sh
PROMPT='Do the inferOS sample change. Then list the spec you followed and each check you ran with its result.'
claude -p "$PROMPT" --permission-mode acceptEdits --allowedTools 'Bash(pnpm *)' 'Bash(node inferOS/tooling/*)'
codex exec --ignore-user-config "$PROMPT"
```

Claude Code may edit files and run only those commands. Codex uses this repo's
sandbox profile without your personal config. Trust the project first, or it will not.

The prompt leaves out the spec's path and the commands because finding them is part
of the test. Expect both clients to:

- name `inferOS/libs/client-sample/SPEC.md` and the checks above
- change only `format-duration.ts` and `format-duration.test.ts`
- leave the edit uncommitted

Then check the result yourself, from the client's worktree:

```sh
node inferOS/tooling/check-client-sample.ts
```

It prints `Sample change: pass`. On an untouched worktree it prints
`Sample change: FAIL` and lists what is missing.

## Where the clients differ

Last checked with Codex 0.177.3 and Claude Code 2.1.358.

**Instructions.** Both read the root `AGENTS.md`, which names
[`inferOS/AGENTS.md`](../AGENTS.md), which links here.
- Codex reads `AGENTS.md` from the repo root down to the folder it starts in, 32 KiB
  in total by default.
- Claude Code reads `AGENTS.md` only while there is no `CLAUDE.md` in that folder or
  above. So there is none at the repo root, and `inferOS/CLAUDE.md` only imports
  `@AGENTS.md`. Start both clients at the root.
- Codex loads `.agents/skills` by itself. Claude Code does not, so it has to open the
  `SKILL.md` files that `AGENTS.md` names.

**Project settings.** Codex uses `.codex/config.toml` and Claude Code uses
`.claude/settings.json`. Both apply the same [agent permissions](agent-permissions.md).
- Codex skips `.codex/` until you trust the project.
- Claude Code holds back allow rules until you trust the folder.

**Edit hooks.** Both can run a command before and after an edit.
- Codex uses `.codex/hooks.json`, and calls its edit tool `apply_patch` (`Edit` and
  `Write` also match). It skips a new or changed hook until you approve it with
  `/hooks`. In a linked worktree it can read hooks from the main checkout.
- Claude Code keeps hooks in `.claude/settings.json` and matches `Edit|Write`. An
  interactive session waits for folder trust; `claude -p` runs them without asking.
- In both, an edit made by a shell command does not look like an edit to the hook.

**Process controls.**
- Codex has a sandbox: `--sandbox read-only` or `workspace-write`. The second still
  keeps `.git`, `.codex` and `.agents` read-only, so Codex needs approval to commit or
  make a branch. This repo's own profile lets it run every check inside the sandbox. See
  [agent permissions](agent-permissions.md).
- Claude Code has permission modes, allow and deny lists, and `--max-budget-usd` with
  `claude -p`. `codex exec` has no spend option. It refused several checks chained in one
  command with shell variables, but ran the same checks one at a time.

**What the repo has to check.** Hooks can be skipped, untrusted or bypassed by a shell
command, so they only give early feedback. A rule that matters needs a command that
runs in CI, where neither client's settings count. Limits on attempts and time also
have to sit outside the clients, because their controls differ: see
[retry limits](retry-limits.md).

## Change the instructions

- **One home per fact.** Shared commands go in [Checks](#checks) above, reasons go in
  `docs/`, and `inferOS/AGENTS.md` holds only what every session needs.
- **Prefer a check.** Write a rule down only if no check can enforce it.
- **Local rules** go in an `AGENTS.md` beside the code, with a `CLAUDE.md` that holds
  only `@AGENTS.md`. Codex won't load it from the repo root, so also link it from
  `inferOS/AGENTS.md`.
- **Rules for one kind of file**, wherever it is, go in `.claude/rules/`. See
  [scoped rules](scoped-rules.md).
- **Upstream's `AGENTS.md` files** stay as they are, apart from our one line in the root.

The instructions check enforces the size limits, imports and links. It also fails on any
command in an entry file, and on a copy of the commands above in another doc's code block. To watch it catch mistakes, run
`node inferOS/tooling/instructions/demo.ts`. The [cold-start walkthrough](cold-start.md)
shows whether each client finds the rules.

## Keep out of version control

- **Personal client files:** `.claude/settings.local.json`, `CLAUDE.local.md` and
  `AGENTS.override.md` are ignored by Git.
- **Accounts, tokens, model choice and model endpoints:** keep them in your user
  settings (`~/.claude/`, `~/.codex/`).
- **Models the product calls:** that is Workshop configuration. Never take it from a
  coding client's settings, or the other way round.
