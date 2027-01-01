# InferOS fork

Rules for work in `inferOS/`. Start your client at the repo root, not in this folder.

## Where to edit

- Edit only inside `inferOS/`, in your own [clean Git worktree](docs/agent-worktrees.md).
- Imports point inward: `apps → infra → domains → libs`. See the [layout](README.md#layout).
- If you have to touch upstream code, read [extension points](docs/extension-points.md) first. Then
  follow the root [AGENTS.md](../AGENTS.md) and the package guide it names.

## Checks

The commands are only in the [development guide](docs/development.md#checks). Run all of them before
you finish. A check that could not run is not a pass.

## Protected files

Do not change these unless a person has approved it for this task:

- **Agent rules:** any `AGENTS.md` or `CLAUDE.md`, `REVIEW.md`, `.claude/`, `.codex/`, `.agents/`
- **Checks and CI:** `inferOS/tooling/`, `.github/`, `scripts/`, and Vite, Vitest, Stryker and
  TypeScript configs
- **Dependencies:** `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc`, `.nvmrc`,
  `inferOS/upstream.json`
- **Deployment:** `wrangler*` files and `cloudflare.config.ts`
- **Interfaces:** `api.ts` and `gatekeeper.ts` in `packages/workshop-shared/src/`
- **Expected results:** acceptance tests, requirements and generated-file manifests

Never read `.env*` or `.dev.vars*`, deploy, or add the `protected-change-approved` label.

## When to stop

Stop and ask the person you work for when:

- the task needs a protected file, a new dependency, a deployment or a secret
- the spec is unclear or conflicts with these rules
- the [escalation rules](../ESCALATION_RULES.md) call for a person's decision
- a check still fails after 3 attempts or 30 minutes

Leave the worktree as it is. Hand over the diff, the last errors and the decision you need. Never
weaken or skip a check to get past it.
