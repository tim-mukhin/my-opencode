# my-opencode

Personal OpenCode tweaks. Each folder is a self-contained feature — copy the
files you want into `~/.config/opencode/`. Built to be cloned by an agent
("set me up like this repo"), not installed wholesale.

## Features

- **[tab-title/](tab-title/)** — terminal tab title with a status icon (`⋯`
  working, `⏸` waiting for you, `↻` retrying, `✳` idle) plus a short
  LLM-generated session label. OpenCode V2 plugin (server + TUI parts).
- **[themes/](themes/)** — `vs-dark.json`, a VS Code Dark+ theme port. Install:
  `cp themes/vs-dark.json ~/.config/opencode/themes/`, then activate via
  `/themes` or `"theme": "vs-dark"` in `~/.config/opencode/opencode.json`.

See each folder's README for details and install steps.
