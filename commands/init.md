---
description: Connect this Claude project to a Linear workspace for memory sync. Runs the OAuth flow and binds the project to a Linear project.
---

Run the init command for the Linear memory sync plugin. This will:

1. Open a browser for Linear OAuth authorization (PKCE flow, local loopback callback).
2. After authorization, prompt the user to either pick an existing Linear project or auto-create one named `claude-memory: <repo-name>`.
3. Persist the token at `~/.claude/plugins/claude-linear-memory/auth.json` and the project mapping at `~/.claude/plugins/claude-linear-memory/projects.json`.

Execute by running:

```
${CLAUDE_PLUGIN_ROOT}/bin/claude-linear-memory init
```

If the command exits successfully, the plugin's `SessionStart` and `Stop` hooks will start syncing memories to Linear automatically. If it fails, surface the error to the user and stop — do not attempt to retry without their input.
