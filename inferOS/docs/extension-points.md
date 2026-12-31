# Extension points

Fork-owned code goes in `inferOS/`. When it has to connect to upstream, use the
first of these that works, and keep the edit to the few lines needed.

## No upstream file changes

- **`inferOS/`**: all fork code, specs and docs.
- **`BUNDLED_BLUEPRINTS_DIR`**: points the Workshop build at our own blueprint set.
- **`GATEKEEPER_*` service bindings**: the router finds gatekeepers by scanning
  its bindings.
- **New files in `.github/workflows/`**: add ours beside upstream's, with an
  `inferOS-workflow-` prefix. Checks for a law use its ID from the
  [README](../README.md#the-12-laws).
- **`Makefile`**: `make check` and `make check-fast`. Upstream has no Makefile.

## Small edits to upstream files

- **`pnpm-workspace.yaml`**: globs for packages under `inferOS/`. This also
  changes `pnpm-lock.yaml`; after a sync conflict, regenerate the lockfile.
- **`vite.config.ts`**: our entry in `jsPlugins`, and lint overrides scoped to
  `inferOS/**`.
- **`package.json`**: one script per fork command.
- **`AGENTS.md`**: one line pointing to our guide.
- **`.gitignore`**: personal coding-client files.

The dev server, config generator and release build only look in `packages/`. A
Worker under `inferOS/` is not picked up by them, so the first issue that needs
one has to choose between a new `packages/` entry and its own tooling.

## Keep out of this repo

- Code or history from earlier InferOS repositories
- Personal or machine settings
- Secrets, including `.env` and `.dev.vars*`
- Deployment targets: account IDs, routes, `wrangler.prod.jsonc` and
  `wrangler.staging.jsonc`
