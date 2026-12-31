# What coding agents may do here

Law `inferOS-workflow-01-least-privilege`. Codex and Claude Code get the same policy.
Start either client at the repo root and trust the project, or part of it won't load.

> Status: written from the client docs. The live results at the end are still to be filled in.

## Policy

- **Allowed:** read the repo, edit `inferOS/`, run the [checks](development.md#checks), use Git locally.
- **Needs approval:** `git push`, any `gh` command, installing packages, other network use, and
  anything outside the sandbox. In Claude Code, also edits to `packages/` and to
  other [protected files](import-fences.md#protected-files).
- **Denied:**
  - reading `.env*`, `.dev.vars*` or credential folders in your home
  - deploying in any form, including Wrangler secrets and the preview and release scripts
  - changing agent policy, `.github/`, Worker configs or `scripts/release/`
  - adding the `protected-change-approved` label
  - in Codex, edits to `packages/` and to other protected files

**Extra writable places:** `~/.cache/inferos/duplicates`, `../inferOS-v2-worktrees` and the shared Git
data. The sandbox ignores a folder that does not exist yet, so create it first.

To change a denied file, edit it yourself in your editor or shell.

## Where it lives

- [`protected-paths.json`](../tooling/agent-policy/protected-paths.json): the path list.
- [`policy.ts`](../tooling/agent-policy/policy.ts): the command rules and decisions.
- [`hook.ts`](../tooling/agent-policy/hook.ts): both clients run it before a tool call. It decides and logs.
- `.claude/settings.json`, and `.codex/` with `config.toml`, `hooks.json` and `rules/`: the clients' own
  rules and sandboxes. These still apply if the hook does not run.

`node inferOS/tooling/agent-policy/check.ts` fails if the settings no longer cover the path list.

## Log

Each decision adds a line to `inferOS/tooling/agent-policy/log/decisions.jsonl`, which Git ignores. It
holds the time, client, event, permission mode, decision and rule name. It never holds a command, path
or file content. A block made by the sandbox after a command starts is not in the log.

## Differences between the clients

- **Asking:** a Claude Code hook can ask for approval. A Codex hook can only deny, so its command rules
  and sandbox do the asking.
- **Hook failure:** Claude Code blocks the call. Codex lets it through, so the native rules must hold.
- **Hook trust:** Codex skips a new or changed hook until you approve it with `/hooks`. In a linked
  worktree it can read hooks from the main checkout.
- **Reading files:** Codex reads through its shell, so its sandbox decides. Claude Code also has file
  tools outside its sandbox, which the deny rules cover.
- **Network:** off in Codex. Claude Code decides per host, and always blocks `api.cloudflare.com`.
- **Worktree folder:** Codex settings cannot name a folder beside the repo, so Codex asks instead.

## What is not guaranteed

These settings stop mistakes. They do not stop someone determined to get past them.

- **Hidden commands:** command rules read text. A script that builds a deploy command gets past them.
  Hidden credentials and the network limits are the backstop.
- **Claude Code's bypass mode:** documented to keep deny rules, ask rules, hooks and the sandbox. It
  skips the prompt for a new network host, so a sandboxed command can reach any host not denied.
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

## Live results

To be filled in after testing both clients in a separate clone.
