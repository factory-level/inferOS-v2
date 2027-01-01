# inferOS v2

This is the "onion architecture for companion workloads" so the upstream fork
doesn't get conflicted. Our code lives here. Upstream Cloudflare OS stays as
close to untouched as we can keep it.

## Layout

Dependencies point inward: `apps → infra → domains → libs`.

- `apps/`: entry points that wire everything together
- `infra/`: adapters for storage, Cloudflare, upstream packages and models
- `domains/`: business rules and the interfaces they need
- `libs/`: small, pure helpers
- `docs/`: specs and engineering rules
- `tooling/`: shared developer scripts, outside the four layers

A layer may import anything further in, never further out. Only `infra/` and
`apps/` may import upstream code.

## Develop

- [Curated libraries](docs/curated-libraries.md) explains how to reuse a library or request review for a new use.
- [Local development](docs/local-development.md): set up, run, test and compare with
  the reviewed baseline

## Upstream

- [`upstream.json`](upstream.json): the upstream commit we are built on
- [Syncing with upstream](docs/upstream-sync.md): review, merge and back out updates
- [Extension points](docs/extension-points.md): where fork changes may touch upstream

## Working here

Start with [AGENTS.md](AGENTS.md), then the [development guide](docs/development.md).
Both are for people and coding clients.

## The 12 laws

AI writes much of the code here, so the repo has to catch its mistakes. Each law
is a target until its issue lands. After that, a check enforces it wherever one can.

Each law has an ID starting with `inferOS-workflow-`. Its CI check uses the same
name, so ours are easy to tell apart from upstream's.

1. **`inferOS-workflow-01-least-privilege`**
   **Least privilege.** Agents get only the tools, commands and files the task
   needs. Everything else is denied or needs approval. (FAC-495)
2. **`inferOS-workflow-02-no-duplicates`**
   **No duplicates.** Every edit is compared by meaning with the functions we
   already have, so most renamed copies get caught.
   [How to](docs/duplicates.md). (FAC-496)
3. **`inferOS-workflow-03-import-fences`**
   **Fence the agent in.** Imports that break the layout above fail. Agents can't
   edit policy, CI or deployment files. [How it works](docs/import-fences.md).
   (FAC-497)
4. **`inferOS-workflow-04-clean-tree`**
   **Start from a clean tree.** Commit your own work first and give each agent
   task its own worktree, so its changes can be thrown away safely.
   [How to](docs/agent-worktrees.md). (FAC-498)
5. **`inferOS-workflow-05-deep-interfaces`**
   **Deep interfaces.** Hide multi-step work behind one simple, typed operation.
   Callers never have to know the order of the steps. (FAC-499)
   Example: [saving a draft](docs/save-draft.md).
6. **`inferOS-workflow-06-regenerate`**
   **Never hand-edit generated code.** Fix the spec and regenerate. This covers
   files marked as generated, not everything an agent touches. (FAC-500)
   Guide: [generated code](docs/generated-code.md).
7. **`inferOS-workflow-07-test-the-tests`**
   **Test the tests.** Use property tests to find breaking inputs and keep those
   inputs as regressions. Use mutation tests to prove the tests can fail. Tests
   never share calculation helpers with the code they check. (FAC-501)
   Guide: [testing the tests](docs/test-the-tests.md).
8. **`inferOS-workflow-08-acceptance-tests`**
   **Critical requirements are tests.** If breaking it would be serious, it gets
   an ID and an acceptance test, not just a line in a spec. (FAC-502)
   How: [acceptance tests](docs/acceptance-tests.md).
9. **`inferOS-workflow-09-short-rules`**
   **Short rules files.** Keep agent instructions brief and close to the code
   they cover. If a check can enforce a rule, use a check.
   [How to change them](docs/development.md#change-the-instructions). (FAC-503)
10. **`inferOS-workflow-10-strict-types`**
    **Strict types.** Wrong signatures fail the build. External data, including
    model output, is validated before use. (FAC-504)
11. **`inferOS-workflow-11-one-pipeline`**
    **One feedback loop.** Hooks and CI run the same pipeline: types, imports,
    duplicates, tests and security. A skipped check is never a pass. (FAC-505)
    See [verification](docs/verification.md).
12. **`inferOS-workflow-12-retry-limits`**
    **No infinite retries.** Attempts, time and spend are capped. At the limit,
    the agent stops and hands over its diff and errors. (FAC-506)

The [M0 exit test](docs/m0/README.md) (FAC-507) proves all 12 with both Codex and
Claude Code before feature work starts.
