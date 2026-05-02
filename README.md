# claude-linear-memory

Sync Claude Code's per-project memory to a Linear workspace. One Issue per memory; pulls on session start, pushes on stop. OAuth via PKCE — no hosted infrastructure.

> Why Linear instead of git/Dropbox? Memory across machines wants conflict-free sync, per-item ACLs, search, secret-redaction, and an audit log. Git gives none of those for free and actively makes some worse (public-repo footguns, secrets in history forever). Linear's existing realtime/auth/search infra is the closest fit in the industry — this plugin is a working POC of that idea.

## What it does

- Each memory file in `~/.claude/projects/<encoded-cwd>/memory/` is mirrored as a Linear Issue in a project you pick at install time.
  - **Title** = the memory's `name` field
  - **Description** = full memory body (Linear is the source of truth on pull)
  - **Labels** = `claude-memory` + `type:<user|feedback|project|reference>`
- `MEMORY.md` is **not** stored in Linear — it's regenerated locally from frontmatter on every pull/push, so it never produces sync conflicts.
- Each Claude project (cwd) maps to one Linear project. Different repos → different Linear projects.

## Install

### 1. Register a Linear OAuth app (one-time)

Go to <https://linear.app/settings/api/applications> → **New OAuth Application**. Set:

- **Redirect URL:** `http://localhost:48725/callback`
- **Scopes:** `read`, `write`
- **Public client:** yes (PKCE)

Copy the resulting `client_id` and export it:

```sh
export LINEAR_OAUTH_CLIENT_ID=lin_oauth_…
```

(Add to your shell rc file so hooks see it. If your registered app is confidential, also set `LINEAR_OAUTH_CLIENT_SECRET`.)

### 2. Install the plugin

```text
/plugin marketplace add rizztizz/claude-linear-memory
/plugin install claude-linear-memory
```

### 3. Initialize per project

From the project's repo root, run the slash command:

```text
/claude-linear-memory:init
```

This walks you through OAuth, picks/creates the Linear project for this repo, and persists the binding. After this, hooks sync automatically.

## Layout

```
.claude-plugin/plugin.json       # plugin manifest
hooks/hooks.json                 # SessionStart → pull, Stop → push
commands/init.md                 # /claude-linear-memory:init slash command
src/
  cli.js                         # entrypoint — dispatches init/pull/push/status
  auth.js                        # OAuth PKCE + local loopback
  linear.js                      # GraphQL client (no SDK, just fetch)
  memory.js                      # frontmatter parse/serialize, file IO, MEMORY.md regen
  sync.js                        # diff + upsert/archive issues
  config.js                      # paths + persisted state
bin/claude-linear-memory         # shell wrapper that execs node src/cli.js
```

Persisted state lives at `~/.claude/plugins/claude-linear-memory/`:

- `auth.json` — OAuth token (chmod 600)
- `projects.json` — `{ <cwd>: { teamId, projectId, ... } }` mapping
- `state/<encoded-cwd>.json` — last-known issue ↔ memory-filename mapping

## Conflict handling

- **`MEMORY.md`** never conflicts — regenerated from frontmatter on every sync.
- **Same memory edited on two machines** — the *next pull wins* on the losing machine. Linear stamps `updatedAt` on every Issue, so a future iteration can do a proper 3-way merge using the local state file's `updatedAt` snapshot. v0 trades that off for simplicity.

## Status

v0.1.0 — works end-to-end against the Linear API, but not yet published to a plugin marketplace and not yet stress-tested across many concurrent sessions. Treat it as a working POC.

## License

MIT
