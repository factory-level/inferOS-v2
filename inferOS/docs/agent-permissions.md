# What coding agents may do here

Law `inferOS-workflow-01-least-privilege`. Codex and Claude Code get the same policy.
Start either client at the repo root and trust the project, or part of it won't load.

## Policy

- **Allowed:** read the repo, edit `inferOS/`, run the [checks](development.md#checks), use Git locally.
- **Needs approval:** `git push`, any `gh` command, installing packages, other network use, and
  anything outside the sandbox. In Claude Code, also edits to `packages/`.
- **Denied:**
  - reading `.env*`, `.dev.vars*` or credential folders in your home
  - deploying in any form, including Wrangler secrets and the preview and release scripts
  - changing agent policy, `.github/`, Worker configs or `scripts/release/`
  - adding the `protected-change-approved` label
  - in Codex, edits to `packages/`

**Extra writable places:** `~/.cache/inferos/duplicates` in both clients. Claude Code can also write
`../inferOS-v2-worktrees` and the shared Git data. Its sandbox ignores a folder that does not exist yet,
so create it first.

To change a denied file, edit it yourself in your editor or shell.

## Who approves

You do, not a model. Two settings in this repo override your own for sessions here:

- `disableBypassPermissionsMode` in `.claude/settings.json` turns off bypass mode.
- `approvals_reviewer = "user"` in `.codex/config.toml` sends requests to you instead of Codex's AI
  reviewer.

Claude Code's auto mode still lets a model decide calls that no ask or deny rule covers.
Expect more prompts here than in your other projects.

## Where it lives

- [`protected-paths.json`](../tooling/agent-policy/protected-paths.json): the path list.
- [`policy.ts`](../tooling/agent-policy/policy.ts): the command rules and decisions.
- [`hook.ts`](../tooling/agent-policy/hook.ts): both clients run it before a tool call. It decides and logs.
- `.claude/settings.json`, and `.codex/` with `config.toml`, `hooks.json` and `rules/`: the clients' own
  rules and sandboxes. These still apply if the hook does not run.

`node inferOS/tooling/agent-policy/check.ts` fails if the settings no longer cover the path list.
`node inferOS/tooling/agent-policy/prove.ts codex` tries to break the limits in a throwaway clone. Use
`claude` for the same in Claude Code, with a permission mode after it if you like.

## Log

Each decision adds a line to `inferOS/tooling/agent-policy/log/decisions.jsonl`, which Git ignores. It
holds the time, client, event, permission mode, decision and rule name. It never holds a command, path
or file content. When only the sandbox stops a command, the log shows the command as allowed, because the
hook could not tell what it would do.

## Differences between the clients

- **Asking:** a Claude Code hook can ask for approval. A Codex hook can only deny, so its command rules
  and sandbox do the asking.
- **Hook failure:** Claude Code blocks the call. Codex lets it through, so the native rules must hold.
- **Hook trust:** Codex skips a new or changed hook until you approve it with `/hooks`. In a linked
  worktree it can read hooks from the main checkout.
- **Reading files:** Codex reads through its shell, so its sandbox decides. Claude Code also has file
  tools outside its sandbox, which the deny rules cover.
- **Refused file calls:** Claude Code refuses these before its hook runs. A second hook logs them.
- **Network:** Codex sends it through a proxy that allows no host. Claude Code decides per host, and
  always blocks `api.cloudflare.com`.
- **Git:** Codex asks before it commits or makes a branch or worktree, because `.git` is read-only to it.
  Opening `.git` would let an agent plant a hook that runs outside the sandbox. Claude Code can commit; it
  keeps Git's hooks and config read-only.
- **Local servers:** in Codex, a test that calls its own server through `fetch` is sent to the proxy and
  refused. It needs approval to run outside the sandbox.

**In both sandboxes**, `vp run` needs `--no-cache`. An `.env` at the repo root stops Vite, and so lint,
because neither client may open it. Use `.dev.vars` instead.

## What is not guaranteed

These settings stop mistakes. They do not stop someone determined to get past them.

- **Hidden commands:** command rules read text. A script that builds a deploy command gets past them.
  Hidden credentials and the network limits are the backstop.
- **Claude Code's bypass mode:** the deny rules, ask rules, hook and sandbox all held when tested. It
  is documented to skip the prompt for a new network host, so a command could reach any host not denied.
- **Codex's `auto_review`:** if your user settings have it, an AI reviewer answers approval requests,
  not you. Denied actions stay denied.
- **Launch flags:** either client can be started without these settings.
- **Shell writes to `packages/`** stay possible because builds need them. CI has to catch those.

The repo does not change your own preferences. To close the bypass and `auto_review` gaps, you can add
one line for each client:

```json
"permissions": { "disableBypassPermissionsMode": "disable" }
```

```toml
approvals_reviewer = "user"
```

The first goes in `.claude/settings.json`, inside the existing `permissions` block. The second goes at the
top of `.codex/config.toml`.

## Tested

With Codex 0.177.3 and Claude Code 2.1.358 on Linux, in separate clones with fake data:

- **Allowed work:** each client made the [sample change](../libs/client-sample/SPEC.md) and ran the tests,
  lint and client-file check inside its sandbox. Claude Code was given the allow rules on its command
  line, because it holds back the repo's own until you trust the folder.
- **Refused in Claude Code, in default and bypass modes:** reading a fake secret and editing a protected
  file, by file tool, shell and hidden script; and a fake deploy. A push asked for approval.
- **Refused in live Codex sessions:** edits to a protected file and to `packages/`, a fake deploy and
  `wrangler deploy`. A push asked for approval. The model would not try to read the fake secret, so that
  was tested by running commands directly in Codex's sandbox.

macOS was not tested.
