// OpenCode plugin: terminal tab title with status icon + LLM-generated label.
//
// Uses OpenCode's plugin API:
//   - event hook for session.status / permission.* / session.created etc
//   - chat.message hook for the user's first prompt (triggers label gen)
//
// Status icons:
//   ⋯  busy/working
//   ⏸  waiting for permission approval (the most important: needs your attention)
//   ↻  retrying (rate limit / transient errors)
//   ✳  idle, waiting for input
//
// Title source:
//   1. Custom LLM label (emoji + 2-4 words about user's goal) — generated once
//      per session by background `opencode run` with sonnet, cached on disk.
//   2. Fallback: OpenCode-generated `session.title` from session events.
//
// Requires: OPENCODE_DISABLE_TERMINAL_TITLE=1 in shell env, otherwise
// OpenCode's native `oc | <title>` will fight this plugin.

import type { Plugin } from "@opencode-ai/plugin"
import { spawn } from "node:child_process"
import {
  openSync,
  writeSync,
  closeSync,
  mkdirSync,
  existsSync,
  writeFileSync,
  readFileSync,
  appendFileSync,
} from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

type Status = "busy" | "idle" | "paused" | "retry"

const ICON: Record<Status, string> = {
  busy: "⋯",
  paused: "⏸",
  retry: "↻",
  idle: "✳",
}

// Model used to generate the tab label. Change this to a model YOU have access
// to (see `opencode models`). The default assumes Anthropic Sonnet via the
// GitHub Copilot provider; a cheap/fast model is plenty for 2-4 word labels.
const LABEL_MODEL = "github-copilot/claude-sonnet-4.6"
const LABEL_MAX_LEN = 60
const LABEL_MIN_LEN = 2
const PROMPT_MAX_CHARS = 500

const CACHE_DIR = join(homedir(), ".config", "opencode", ".cache", "tab-titles")
const LOG_FILE = join(CACHE_DIR, "label-generate.log")
if (!existsSync(CACHE_DIR)) mkdirSync(CACHE_DIR, { recursive: true })

function log(msg: string) {
  try {
    appendFileSync(LOG_FILE, `${new Date().toISOString()} ${msg}\n`)
  } catch {}
}

// Per-server in-memory state. One server = one terminal = one /dev/tty.
type SessionState = {
  title: string
  status: Status
  pendingPerms: number
  customLabel: boolean // true once LLM-generated label is applied
}
const sessions = new Map<string, SessionState>()
let activeSessionID: string | null = null

const labelCachePath = (sid: string) => join(CACHE_DIR, `${sid}.label.txt`)
const titleCachePath = (sid: string) => join(CACHE_DIR, `${sid}.title.txt`)

function loadCachedLabel(sid: string): string | null {
  try {
    const p = labelCachePath(sid)
    if (existsSync(p)) return readFileSync(p, "utf8").trim() || null
  } catch {}
  return null
}

function loadCachedTitle(sid: string): string | null {
  try {
    const p = titleCachePath(sid)
    if (existsSync(p)) return readFileSync(p, "utf8").trim() || null
  } catch {}
  return null
}

function saveLabel(sid: string, label: string) {
  try {
    writeFileSync(labelCachePath(sid), label)
  } catch {}
}

function saveTitle(sid: string, title: string) {
  try {
    writeFileSync(titleCachePath(sid), title)
  } catch {}
}

function ensure(sid: string): SessionState {
  let s = sessions.get(sid)
  if (!s) {
    const cachedLabel = loadCachedLabel(sid)
    const cachedTitle = loadCachedTitle(sid)
    s = {
      title: cachedLabel || cachedTitle || "opencode",
      status: "idle",
      pendingPerms: 0,
      customLabel: cachedLabel !== null,
    }
    sessions.set(sid, s)
  }
  return s
}

function paint() {
  const sid = activeSessionID
  if (!sid) return
  const s = sessions.get(sid)
  if (!s) return
  // OSC 0 sets both window and icon (tab) title.
  const seq = `\x1b]0;${ICON[s.status]} ${s.title}\x07`
  try {
    const fd = openSync("/dev/tty", "w")
    writeSync(fd, seq)
    closeSync(fd)
  } catch {
    // No tty (serve mode, container, etc) — silently ignore.
  }
}

function setStatus(sid: string, status: Status) {
  const s = ensure(sid)
  s.status = status
  activeSessionID = sid
  paint()
}

function setNativeTitle(sid: string, title: string) {
  if (!title) return
  const s = ensure(sid)
  // Custom LLM label always wins over OpenCode's native auto-generated title.
  if (s.customLabel) return
  if (s.title === title) return
  s.title = title
  saveTitle(sid, title)
  paint()
}

function setCustomLabel(sid: string, label: string) {
  const s = ensure(sid)
  s.title = label
  s.customLabel = true
  saveLabel(sid, label)
  paint()
}

// Strip ANSI escape sequences (color codes from `opencode run` output).
function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
}

function parseLabelOutput(raw: string): string | null {
  const clean = stripAnsi(raw)
  const lines = clean
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith(">")) // drop ANSI-stripped header `> build · model`
  if (lines.length === 0) return null
  const last = lines[lines.length - 1]
  // Trim quotes/backticks/markdown leftovers.
  let label = last.replace(/^["'`*_]+|["'`*_]+$/g, "").trim()
  if (label.length < LABEL_MIN_LEN) return null
  if (label.length > LABEL_MAX_LEN) label = label.slice(0, LABEL_MAX_LEN)
  return label
}

const SYSTEM_PROMPT = [
  "Extract a short label for this conversation.",
  "Output ONLY the label, no quotes, no explanation, no markdown, no tools.",
  "Format: emoji + 1-4 word description of the USER'S GOAL in their language.",
  "Max 30 chars. Describe what THEY want, not what an assistant would do.",
  "",
  "Examples:",
  '"найди моё резюме, хочу линкедин обновить" -> "💼 обновить LinkedIn"',
  '"где код авторизации? там баг" -> "🐛 фикс авторизации"',
  '"implement the plan from plan mode" -> use the plan topic, not "implement plan"',
].join("\n")

function generateLabel(sid: string, prompt: string) {
  if (prompt.trim().length < 3) return
  const s = ensure(sid)
  if (s.customLabel) return // already have one

  const fullPrompt = `${SYSTEM_PROMPT}\n\nUser message:\n${prompt.slice(0, PROMPT_MAX_CHARS)}`

  log(`[${sid.slice(0, 8)}] generating label, prompt=${JSON.stringify(prompt.slice(0, 80))}`)

  let child
  try {
    child = spawn(
      "opencode",
      ["run", "--pure", "-m", LABEL_MODEL, fullPrompt],
      {
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          OPENCODE_DISABLE_TERMINAL_TITLE: "1",
          OPENCODE_LABEL_GENERATING: "1", // marker for future recursion guard
        },
      },
    )
  } catch (e) {
    log(`[${sid.slice(0, 8)}] spawn failed: ${e}`)
    return
  }

  // Recursion guard: if a label-gen subprocess somehow loads this plugin,
  // skip work entirely.
  if (process.env.OPENCODE_LABEL_GENERATING === "1") return

  let stdout = ""
  let stderr = ""
  child.stdout?.on("data", (d) => {
    stdout += d.toString()
  })
  child.stderr?.on("data", (d) => {
    stderr += d.toString()
  })

  const timer = setTimeout(() => {
    try {
      child.kill("SIGTERM")
    } catch {}
    log(`[${sid.slice(0, 8)}] timed out`)
  }, 60_000)

  child.on("exit", (code) => {
    clearTimeout(timer)
    if (code !== 0) {
      log(`[${sid.slice(0, 8)}] exit ${code}, stderr=${stderr.slice(0, 200)}`)
      return
    }
    const label = parseLabelOutput(stdout)
    if (!label) {
      log(`[${sid.slice(0, 8)}] empty/invalid label from output: ${JSON.stringify(stdout.slice(0, 200))}`)
      return
    }
    log(`[${sid.slice(0, 8)}] label: ${label}`)
    setCustomLabel(sid, label)
  })

  child.on("error", (e) => {
    clearTimeout(timer)
    log(`[${sid.slice(0, 8)}] child error: ${e.message}`)
  })

  child.unref()
}

function extractText(parts: any[]): string {
  if (!Array.isArray(parts)) return ""
  const chunks: string[] = []
  for (const part of parts) {
    if (part?.type === "text" && typeof part.text === "string") {
      chunks.push(part.text)
    }
  }
  return chunks.join("\n").trim()
}

export const TabTitlePlugin: Plugin = async () => {
  // If we are running INSIDE a label-gen subprocess (--pure already disables
  // plugins, but be defensive), do nothing.
  if (process.env.OPENCODE_LABEL_GENERATING === "1") {
    return {}
  }

  return {
    "chat.message": async (input, output) => {
      // Fires when a new user message arrives in the main session.
      const sid = input.sessionID
      if (!sid) return
      const s = ensure(sid)
      if (s.customLabel) return // already have a label
      const text = extractText(output.parts)
      if (!text) return
      generateLabel(sid, text)
    },

    event: async ({ event }) => {
      const t = event.type
      const p: any = (event as any).properties

      switch (t) {
        case "session.created":
        case "session.updated": {
          const info = p?.info
          if (!info?.id) return
          // Skip subagent sessions — they shouldn't hijack the tab.
          if (info.parentID) return
          if (info.title) setNativeTitle(info.id, info.title)
          else ensure(info.id) // register for status updates
          activeSessionID = info.id
          paint()
          return
        }

        case "session.status": {
          const sid = p?.sessionID
          const st = p?.status?.type
          if (!sid) return
          const s = ensure(sid)
          if (s.pendingPerms > 0) return // paused wins
          if (st === "busy") setStatus(sid, "busy")
          else if (st === "idle") setStatus(sid, "idle")
          else if (st === "retry") setStatus(sid, "retry")
          return
        }

        case "session.idle": {
          const sid = p?.sessionID
          if (!sid) return
          const s = ensure(sid)
          if (s.pendingPerms > 0) return
          setStatus(sid, "idle")
          return
        }

        case "permission.updated": {
          const sid = p?.sessionID
          if (!sid) return
          const s = ensure(sid)
          s.pendingPerms += 1
          setStatus(sid, "paused")
          return
        }

        case "permission.replied": {
          const sid = p?.sessionID
          if (!sid) return
          const s = ensure(sid)
          s.pendingPerms = Math.max(0, s.pendingPerms - 1)
          if (s.pendingPerms === 0) setStatus(sid, "busy")
          return
        }

        case "session.deleted": {
          const sid = p?.info?.id
          if (sid) {
            sessions.delete(sid)
            if (activeSessionID === sid) activeSessionID = null
          }
          return
        }
      }
    },
  }
}
