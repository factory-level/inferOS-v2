# Local development

Set up, run and check the repo without a Cloudflare login, an API key, a managed
AI service or Ollama.

## Prerequisites

- **Node 24.19.0**, from `.nvmrc`. Upstream only names it in its CI workflow.
- **pnpm 11.17.0**, from `packageManager` in `package.json`. Corepack comes with
  Node 24 and provides it: `corepack enable pnpm`.
- **Git**, with full history. One upstream test builds an older revision.
- **Chromium** for the browser tests, installed below.

With nvm, `nvm install` in the repo root reads `.nvmrc`. It also refreshes nvm's
LTS aliases, so a default set to `lts/*` can stop resolving. If that happens,
point it at a version you have: `nvm alias default <version>`.

## Install

```sh
nvm use
pnpm install --frozen-lockfile
pnpm --filter @gadgets/workshop-frontend exec playwright install chromium
```

Do this before `pnpm run-local`, which runs a plain `pnpm install` and could
otherwise change the lockfile. Playwright deletes cached browsers that no
installed Playwright version asks for.

Settings are optional. [`dev.vars.example`](dev.vars.example) lists the common ones.

## Start, try and stop Workshop

```sh
pnpm run-local --port 8790
```

Once it says it is ready, in a second terminal:

```sh
export CFOS_API_URL=http://localhost:8790 CFOS_API_PASSWORD=local-only-password
pnpm cf-os api create-account dev
pnpm cf-os api --username dev new-workspace set-title "Smoke test"   # prints the workspace id
pnpm cf-os api --username dev open-workspace <id> get-metadata
```

In a browser, sign in at <http://localhost:8790> as `dev` with that password. The
first time, click through the setup steps; a model and connected accounts are
optional. Then open `http://localhost:8790/workspace/<id>`. The Workspaces page
does not list a workspace that is still empty.

Chatting with an agent needs a model; nothing else here does.

Stop it with Ctrl-C in the first terminal. Local data stays in
`packages/*/.wrangler/state`; delete those folders to start empty. The build also
leaves an untracked `.tanstack/` folder in the root. Delete it, do not commit it.

## Check your work

```sh
pnpm lint        # lint, script types, generated configs, build and type checks
pnpm test        # every test, cached
```

Tests use fake vendors and a scripted model. The suites that call a real vendor
skip themselves without credentials, and `pnpm evals`, which calls real models,
is not part of `pnpm test`.

## The baseline

[`baseline/`](baseline/) holds the reviewed results for the pinned upstream
revision. To tell a new failure from an inherited one, compare a run with it:

```sh
node inferOS/tooling/baseline.ts --compare inferOS/docs/baseline/upstream.json
```

It runs upstream's CI stages without the cache, prints each difference and exits:

- **0**: matches the baseline. Added tests and different durations are fine.
- **1**: a stage or test newly fails, is newly skipped or has disappeared.
- **2**: something could not run or did not finish, so there is no verdict.

Options:

- `--package <name>` runs and compares one package's tests, such as
  `--package @gadgets/router`. Use it to recheck a failure that may be flaky; the
  known ones are listed in [`baseline/`](baseline/README.md).
- `--checkout <path>` checks another worktree.
- `--out <path>` chooses where logs and the inventory go. Default: a new temporary folder.
- `--offline` blocks all network access except localhost once dependencies are
  installed. Linux only.

It uses a temporary home folder and passes on none of your environment
variables, so logins and keys cannot affect the result. The tests run in the same
groups as upstream's CI, one group after another. Close other heavy work first:
upstream kills a suite that prints nothing for 60 seconds or runs for 15 minutes,
and a busy machine can hit either limit.

Changing `baseline/upstream.json` needs human review. After an
[upstream sync](upstream-sync.md), record it again from a worktree at the new
pin, using `--checkout` and no `--compare`.
