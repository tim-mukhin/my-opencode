# tab-title (OpenCode V2 plugin)

Terminal tab title with a status icon + a short session label.

```
⋯ 💼 обновить LinkedIn   working
⏸ 💼 обновить LinkedIn   waiting for you (permission request / question)
↻ 💼 обновить LinkedIn   retrying (rate limit / transient error)
✳ 💼 обновить LinkedIn   idle / done
```

Requires OpenCode V2. V1 plugins don't run in V2, and the V1 version of this
plugin is gone from this repo (see git history).

## How it works

In V2 the OpenCode server is a shared background service without a terminal,
and every `opencode` TUI connects to it. So the plugin has two parts:

- **`index.ts` (server)** — hooks OpenCode's session title generation
  (`ctx.session.hook("title")`) and swaps the prompt: the title becomes
  emoji + 1-4 words about the user's goal, in the user's language. It's
  OpenCode's own session title, so it's stored with the session, survives
  restarts, and shows in the session list. No background processes, no cache.
- **`tui.ts` (TUI)** — runs in each terminal, follows the open session and
  paints `<icon> <title>` via `renderer.setTerminalTitle`. Busy/idle comes
  from the TUI's session store (`data.session.status`); TUI plugins don't get
  `session.status` / `session.idle` events. Events add the rest:
  `session.retry.scheduled` (`↻`), `permission.asked/replied` and
  `form.created/replied/cancelled` (`⏸`). Subagent sessions count
  toward the root session's status (e.g. a subagent waiting for permission
  shows `⏸`). Before a session is opened, the tab shows the directory name.

The label prompt only applies to titles generated after install; existing
sessions keep their old titles.

## Install

```bash
mkdir -p ~/.config/opencode/plugins/tab-title
cp tab-title/index.ts tab-title/tui.ts ~/.config/opencode/plugins/tab-title/
```

Turn off OpenCode's own terminal title (it fights the plugin) in
`~/.config/opencode/cli.json`:

```json
{ "terminal": { "title": false } }
```

Pick the title model (the built-in `title` agent) in
`~/.config/opencode/opencode.json` — a model **you** have access to
(`opencode models` lists them):

```json
{ "agents": { "title": { "model": "github-copilot/claude-sonnet-5.5" } } }
```

OpenCode picks the plugin up without a restart. Check that it's active:

```bash
opencode api get /api/plugin | jq '.data[] | select(.id == "my.tab-title")'
```

VS Code: the terminal tab shows the title only with
`"terminal.integrated.tabs.title": "${sequence}"`.
