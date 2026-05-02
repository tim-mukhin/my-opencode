# my-opencode

Personal OpenCode config: themes, settings, and tooling.

## What's here

- `themes/vs-dark.json` - VS Code Dark+ theme port for OpenCode. Mirrors the colors of the default VS Code dark theme (syntax, diff, markdown, panels).

## Install

```bash
mkdir -p ~/.config/opencode/themes
cp themes/vs-dark.json ~/.config/opencode/themes/
```

Then activate via `/themes` in OpenCode (or set `"theme": "vs-dark"` in `~/.config/opencode/opencode.json`).
