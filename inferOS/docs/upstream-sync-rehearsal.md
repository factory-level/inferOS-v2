# Upstream sync rehearsal, 2026-12-30

Upstream had nothing newer than our pin, so the rehearsal started from an older
upstream commit and synced forward to the pin. It ran in a throwaway local
worktree and branch, both since removed. Nothing was pushed.

- **Start:** `2d4d33b683e4885b4490a5a7d070e6c0ff818f25` plus the `inferOS/` skeleton
- **Target:** `f348329877d85e98087aa80f5ff984f1d20b2b67`, 20 commits and 444 files later
- **Tools:** Node 24.14.0 (upstream CI uses 24.19.0), pnpm 11.17.0

## Sync

- `git merge --no-ff --no-commit upstream/main`: no conflicts.
- Pin updated in the merge commit. `git merge-base HEAD upstream/main` matched it,
  and nothing outside `inferOS/` differed from upstream.
- `pnpm install --frozen-lockfile`: passed.
- The four steps of `pnpm lint` (`lint:check`, `types:scripts`, `configs:check`,
  `types:check`), run in parallel: all passed, with lint warnings.
- `pnpm test`: not run. FAC-493 records the test baseline.

## Recovery

- **Conflict:** a deliberate edit to `packages/api-cli/src/paths.ts` conflicted.
  `git merge --abort` restored the branch with a clean status.
- **Completed merge:** `git revert -m 1` produced exactly the tree from before the
  sync, including the old pin.
- **Retry:** merging again said "Already up to date". Reverting the revert
  produced exactly the synced tree.
- **Default branch:** `main` was at
  `f348329877d85e98087aa80f5ff984f1d20b2b67` before and after.

## Other repositories

Branches, tags, environments, recent deployments and visibility of the three
existing factory-level repositories were identical in GitHub snapshots taken
before and after. Cloudflare accounts were not checked; no deploy command was run.
