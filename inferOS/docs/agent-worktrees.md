# One clean worktree per agent task

Law 4, `inferOS-workflow-04-clean-tree`. Each agent task gets its own branch and
folder, so you can throw its work away without touching yours or another agent's.

Run these from the repo root, in any checkout. Each exits with 0 if done, 1 if it
refused and changed nothing, and 2 if it could not run.

```sh
node inferOS/tooling/task/task.ts start my-task            # new branch and folder
node inferOS/tooling/task/task.ts diff my-task             # the task's changes; --stat for a summary
node inferOS/tooling/task/task.ts abandon my-task          # remove the folder, keep the work
```

## Start

`start` creates branch `my-task` in `../<repo>-worktrees/my-task`, beside the main
checkout. It starts from your current commit, or from `--base <commit>`, and records
that commit as the task's base.

If your checkout has staged, unstaged or untracked files, `start` lists them and
stops, because the agent would not see them. Either commit them first, or run the
command it prints to start without them. Your files stay as they are both ways.

Ignored files, such as `node_modules` and `.dev.vars`, are not copied. Set the new
folder up like a fresh checkout, then start one client inside it:

- **Claude Code:** `cd <folder> && claude`. Leave out `--worktree`, which would make a
  second worktree with no recorded base.
- **Codex:** `codex --cd <folder>`, without `--sandbox`, which would switch off the repo's own profile. Its sandbox can edit the
  folder but not Git's shared data, so `git add` and `git commit` fail there unless
  you approve them. Commit checkpoints yourself if you would rather not.

Run `start`, `diff` and `abandon` from your own terminal. They write to Git's shared
data too.

## Checkpoint

Commit inside the task's folder whenever the work is worth keeping:

```sh
git add -A && git commit -m "Checkpoint: what works so far"
```

## Compare

`diff` shows everything since the base: commits, uncommitted edits, and new and
deleted files. Work added to other branches does not appear. If the task merged or
rebased, `diff` warns that it also shows work from elsewhere.

## Hand off

1. Stop the first client, so two agents never edit one folder.
2. Commit a checkpoint.
3. Give the next person or agent the task name, the base commit, the output of
   `diff --stat`, the failing checks and the next step.

They carry on in the same folder. The base is recorded only on this machine, so for
another machine push the branch and send the base commit too.

## Clean up

Stop the client first, and run this from another checkout.

- **`abandon my-task`** commits unfinished work to the task's branch, then removes the
  folder. `diff` still works. Ignored files in the folder are deleted.
- **`abandon my-task --discard`** also deletes the branch and all its work. Use it to
  retry under the same name, or after the work is merged.

## See it work

These run each case, good and bad, in a throwaway repository:

```sh
node inferOS/tooling/task/demo.ts dirty      # my uncommitted work is refused and kept
node inferOS/tooling/task/demo.ts abandon    # one of two tasks is thrown away
node inferOS/tooling/task/demo.ts diff       # only the agent's changes are shown
```

## Never do this to undo a task

- **`git stash`**: every worktree shares one stash, so you can take someone else's work.
- **`git reset --hard`, `git clean` or `git checkout .`** outside the task's own folder.
- **Deleting the folder by hand**: uncommitted work is lost and Git still lists it.
