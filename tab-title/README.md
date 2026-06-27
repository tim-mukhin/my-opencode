# tab-title (OpenCode plugin)

Terminal tab title with a status icon + an LLM-generated session label.

```
⋯ 💼 обновить LinkedIn   working
⏸ 💼 обновить LinkedIn   waiting for permission (needs your attention)
↻ 💼 обновить LinkedIn   retrying (rate limit / transient error)
✳ 💼 обновить LinkedIn   idle / done
```

The label (emoji + 2-4 words about your goal, in your language) is generated
once per session by a background `opencode run` and cached on disk, so it
survives restarts and always wins over OpenCode's auto-generated title.

## Install

```bash
mkdir -p ~/.config/opencode/plugins
cp tab-title/tab-title.ts ~/.config/opencode/plugins/
```

The plugin needs `@opencode-ai/plugin`. If `~/.config/opencode/` has no
`package.json` yet:

```bash
cd ~/.config/opencode
bun init -y
bun add @opencode-ai/plugin
```

Disable OpenCode's native terminal title (it fights the plugin) in your shell rc:

```bash
export OPENCODE_DISABLE_TERMINAL_TITLE=1
```

## Choose your model

The label model is a constant near the top of `tab-title.ts`:

```ts
const LABEL_MODEL = "github-copilot/claude-sonnet-4.6"
```

Set it to a model **you** have access to (`opencode models` lists them). A
cheap/fast model is plenty for short labels — Sonnet is just the default.

## How it works

One OpenCode server = one terminal = one tab.

```
event: session.status busy/idle/retry  -> ⋯ / ✳ / ↻
event: permission.updated/replied      -> ⏸ (highest priority)
event: session.created/updated         -> register session, capture native title
hook:  chat.message (first user prompt) -> spawn detached:
                                            opencode run --pure -m <LABEL_MODEL>
                                            -> stdout = "💼 обновить LinkedIn"
                                            -> cache to disk, set as title forever
```

Subagent sessions (with `parentID`) are skipped so they don't hijack the tab.

- Cache: `~/.config/opencode/.cache/tab-titles/<sid>.{label,title}.txt`
- Log: `~/.config/opencode/.cache/tab-titles/label-generate.log`
