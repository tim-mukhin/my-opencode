// OpenCode V2 plugin, server part: replaces the prompt OpenCode uses to
// generate session titles, so the title becomes a short tab label
// (emoji + 1-4 words about the user's goal, in the user's language).
//
// The title is OpenCode's own session title: it is stored with the session,
// survives restarts, and shows up in the session list and in OpenCode's tabs.
// The TUI part (tui.ts) paints it into the terminal tab with a status icon.
//
// The model is the built-in `title` agent's model. Pick it in opencode.json:
//   "agents": { "title": { "model": "github-copilot/claude-sonnet-5.5" } }

import { Plugin } from "@opencode/plugin"

const LABEL_PROMPT = [
  "You generate a short label for a chat session. It is shown in a terminal tab.",
  "Output ONLY the label: no quotes, no explanation, no markdown, no trailing punctuation.",
  "Format: one emoji + 1-4 words describing the USER'S GOAL, in the language of the user's message.",
  "Max 30 characters. Describe what THEY want, not what an assistant would do.",
  "",
  "Examples:",
  '"найди моё резюме, хочу линкедин обновить" -> 💼 обновить LinkedIn',
  '"где код авторизации? там баг" -> 🐛 фикс авторизации',
  '"set up webhooks for our GitHub repo" -> 🪝 GitHub webhooks setup',
  '"implement the plan from plan mode" -> use the plan topic, not "implement plan"',
].join("\n")

export default Plugin.define({
  id: "my.tab-title",
  async setup(ctx) {
    await ctx.session.hook("title", (event) => {
      event.system = [{ type: "text", text: LABEL_PROMPT }]
    })
  },
})
