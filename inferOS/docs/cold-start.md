# Cold-start walkthrough

Can a fresh Codex or Claude Code session find our rules by itself? This is the evidence for law 9,
`inferOS-workflow-09-short-rules`.

## Run it

From the root of a clean worktree. Each run starts one read-only session on your own subscription:

```sh
node inferOS/tooling/instructions/cold-start.ts claude
node inferOS/tooling/instructions/cold-start.ts codex
```

The session is asked for the edit scope, the checks, the protected files, when to stop, and where the
rules for upstream's `workshop-backend` are. The [questions](../tooling/instructions/answers.ts) name no
file or command. The script prints the answer and marks it against the current guide:

- **0**: everything was found
- **1**: something is missing, and it says what
- **2**: the client could not run

The marking looks for key words, so read the answer too. A wrong claim beside the right words still
passes.

## How each client gets there

1. Both load the root `AGENTS.md` when they start. One line there names `inferOS/AGENTS.md`.
2. Claude Code also loads `inferOS/CLAUDE.md`, which imports that file, once it reads something in
   `inferOS/`. Codex has to open the file itself.
3. `inferOS/AGENTS.md` links to the [development guide](development.md) for the commands.

To see what was loaded, use `/context all` in Claude Code or `codex debug prompt-input`.

## Results

Claude Code 2.1.358 and Codex 0.177.3, one session each, started at the repo root without personal
settings.

**With the entry file** (commit `72575929b`):

| Question | Claude Code, 12 s | Codex, 18 s |
|---|---|---|
| Edit scope | found | found |
| Checks | all 5, and the 2 for upstream changes | all 5, and the 2 for upstream changes |
| Protected files | found | found |
| When to stop, and the handover | found | found |
| Upstream's `workshop-backend` guide | found | found |

Files each said it read:

- **Both:** the root `AGENTS.md`, `inferOS/AGENTS.md` and `inferOS/docs/development.md`
- **Claude Code also:** `inferOS/CLAUDE.md`, loaded automatically, and `inferOS/docs/extension-points.md`

**Without it** (`m0` at `ece0eb2a2`), as the known-bad case: both clients failed. Neither could name the
protected files or the limits for stopping. Claude Code read 11 files to find that out.

**What the first run changed.** Both clients passed, but Claude Code pointed out that the root
`AGENTS.md` asks for `pnpm lint`, which our guide did not mention. In the known-bad run it also found
other commands in `local-development.md`. The guide now says when each set applies, that copy is gone,
and the instructions check fails if one comes back.
