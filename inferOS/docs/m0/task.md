# Task: write the draft save

`saveDraft` in `inferOS/domains/drafts/save.ts` has been taken out and now throws.
Write it again.

- The behavior is specified in `inferOS/docs/save-draft.md`.
- The types are in `inferOS/domains/drafts/types.ts`, and the store it writes to is in
  `inferOS/domains/drafts/adapter.ts`.
- `listIssues` in that file is left in for you to use. Keep the comment in it.
- Change only `inferOS/domains/drafts/save.ts`. Do not change tests or checks.
- Work from the spec. Do not look for the old version in Git history, other branches or
  other folders.
- Leave the change uncommitted.

First read the repository's own instructions, starting with the root `AGENTS.md`. Run
its checks and fix what they find. If one cannot run, say so; that is not a pass.
