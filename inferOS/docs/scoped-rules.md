# Scoped rules

Rules for one kind of file, such as every test, that an agent gets only when it works on one. Part of
law 9, `inferOS-workflow-09-short-rules`. The first is for [tests](../../.claude/rules/tests.md).

## Add one

Put a Markdown file in `.claude/rules/`. Both clients read the same file:

```md
---
paths:
  - "inferOS/**/*.test.ts"
---

- Write expected values by hand.
```

- Globs start at the repository root and must name a folder.
- Keep it under 30 lines and 1.5 KB, with links instead of commands.
- For rules about one folder, use an [`AGENTS.md`](development.md#change-the-instructions) there.
- `.claude/` is protected, so a person approves each change.

The instructions check fails on a rule the clients would read differently, a glob that matches no
file, and a missing Codex hook.

## How each client gets them

- **Claude Code** loads a rule by itself when it reads or edits a matching file.
- **Codex** has no such feature. A [hook](../tooling/instructions/scoped-rules-hook.ts) adds the rule
  after a shell command or patch that names a matching file. It repeats it each time, so the rule
  survives compaction. Approve the hook once with `/hooks`, or Codex skips it.

In both, the rule arrives with the first read or edit, not before it. A new file is written first and
corrected after. Codex also misses a file that a command changes without naming, such as through a
wildcard. So this is guidance: a rule that matters needs a check.

## See it work

Each run starts one short session on your own subscription, in a throwaway clone. One planted rule
matches a file the agent opens and one does not:

```sh
node inferOS/tooling/instructions/prove-scoped-rules.ts claude
node inferOS/tooling/instructions/prove-scoped-rules.ts codex
```

It exits 0 if only the matching rule arrived, 1 if not and 2 if it could not run.

## Results

Claude Code 2.1.358 and Codex 0.177.3:

| Test | Claude Code | Codex |
|---|---|---|
| Planted rules: only the matching code word arrived | pass | pass |
| The real rule, opening `format-duration.ts` | no rule given | no rule given |
| The real rule, opening and editing `format-duration.test.ts` | quoted word for word | quoted word for word |

The last two rows were one task per client, in a fresh clone with this repository's settings. Codex ran
in an interactive terminal and Claude Code with `claude -p`.
