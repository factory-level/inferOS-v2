# Syncing with upstream

InferOS v2 is a fork of [Cloudflare OS](https://github.com/cloudflare/cloudflare-os)
(Apache-2.0; keep the root `LICENSE`). `inferOS/upstream.json` records the
upstream commit we are built on.

## Set up a clone

`origin` is our fork. `upstream` is fetch-only, `main` only, without tags:

```sh
git remote add --no-tags -t main upstream https://github.com/cloudflare/cloudflare-os.git
git remote set-url --push upstream DISABLED
git fetch upstream
```

Remotes live in the clone, not in the repo, so each new clone needs this once.
Worktrees of one clone share them.

## Check the pin

```sh
PIN=$(node -p "require('./inferOS/upstream.json').commit")
git merge-base HEAD upstream/main      # prints the same commit as $PIN
git diff --stat "$PIN" HEAD            # everything the fork changed
```

## Review and merge an update

Work in a temporary worktree, never on `main`. Replace `<base>` with the branch
that will receive the sync.

```sh
git fetch upstream
git worktree add -b sync/upstream-<date> ../sync-upstream <base>
cd ../sync-upstream
PIN=$(node -p "require('./inferOS/upstream.json').commit")
git log --oneline "$PIN"..upstream/main
git diff --stat "$PIN" upstream/main
git diff "$PIN" upstream/main -- .github scripts/release pnpm-workspace.yaml package.json LICENSE
git merge --no-ff --no-commit upstream/main
```

1. Read the last diff closely: it covers CI, releases, dependencies and the license.
2. Resolve conflicts in favour of upstream, then reapply our change at an
   [extension point](extension-points.md).
3. Set `commit` and `committedAt` in `inferOS/upstream.json` to the new
   `upstream/main`, stage it and commit. The merge and its pin are one commit.
4. Validate with `pnpm install --frozen-lockfile`, `pnpm lint` and `pnpm test`.
5. Land it as a **merge commit**. A squash or rebase loses the shared history, and
   the next sync would conflict with changes we already have.

## Back out

- **Before the merge is committed:** `git merge --abort`.
- **Committed but not landed:** remove the temporary worktree and its branch.
- **Landed:** `git revert -m 1 <merge commit>`. This also restores the old pin.

After a revert, Git still counts that upstream history as merged: merging again
says "Already up to date", and `git merge-base` no longer matches the pin. To
retry, revert the revert commit first, then fix the problem or merge newer
upstream work.

The [rehearsal record](upstream-sync-rehearsal.md) shows each of these steps run.
