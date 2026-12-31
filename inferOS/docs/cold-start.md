# Cold-start walkthrough

Can a fresh Codex or Claude Code session find our rules by itself? This is the evidence for law 9,
`inferOS-workflow-09-short-rules`.

> Status: written, not yet run. The results are still to be filled in.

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

To be filled in.
