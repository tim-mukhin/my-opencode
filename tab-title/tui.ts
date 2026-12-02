// OpenCode V2 plugin, TUI part: terminal tab title = status icon + session title.
//
//   ⋯  working
//   ⏸  waiting for you (permission request or question)
//   ↻  retrying (rate limit / transient provider error)
//   ✳  idle, ready for input
//
// In V2 the server is a shared background service with no terminal, so the
// title is painted from the TUI process, which owns this terminal tab.
// Disable OpenCode's own title in ~/.config/opencode/cli.json:
//   "terminal": { "title": false }

import { Plugin } from "@opencode/plugin/tui"
import { basename } from "node:path"

type Status = "busy" | "paused" | "retry" | "idle"

const ICON: Record<Status, string> = {
  busy: "⋯",
  paused: "⏸",
  retry: "↻",
  idle: "✳",
}

const TITLE_MAX_LEN = 60
const REPAINT_MS = 500

export default Plugin.define({
  id: "my.tab-title.tui",
  setup(context) {
    const { data } = context

    // Live state from server events, keyed by session ID.
    const statusBySession = new Map<string, "busy" | "retry" | "idle">()
    const permissions = new Map<string, Set<string>>()
    const forms = new Map<string, Set<string>>()

    const add = (map: Map<string, Set<string>>, sessionID: string, id: string) => {
      let set = map.get(sessionID)
      if (!set) map.set(sessionID, (set = new Set()))
      set.add(id)
    }
    const remove = (map: Map<string, Set<string>>, sessionID: string, id: string) => {
      map.get(sessionID)?.delete(id)
    }

    const waiting = (sessionID: string) =>
      (permissions.get(sessionID)?.size ?? 0) > 0 ||
      (forms.get(sessionID)?.size ?? 0) > 0 ||
      (data.session.permission.list(sessionID)?.length ?? 0) > 0 ||
      (data.session.form.list(sessionID)?.length ?? 0) > 0

    const statusOf = (sessionID: string) =>
      statusBySession.get(sessionID) ?? (data.session.status(sessionID) === "running" ? "busy" : "idle")

    const compute = (): string => {
      const route = context.ui.router.current()
      const fallback = basename((context.location ?? data.location.default()).directory)
      if (route.type !== "session") return `${ICON.idle} ${fallback}`

      const rootID = data.session.root(route.sessionID)
      const family = data.session.family(rootID)
      const ids = family.length > 0 ? family : [rootID]

      let status: Status = "idle"
      if (ids.some(waiting)) status = "paused"
      else if (ids.some((id) => statusOf(id) === "retry")) status = "retry"
      else if (ids.some((id) => statusOf(id) === "busy")) status = "busy"

      const title = (data.session.get(rootID)?.title || fallback).replace(/\s+/g, " ").trim()
      return `${ICON[status]} ${title.slice(0, TITLE_MAX_LEN)}`
    }

    let painted = ""
    const paint = () => {
      try {
        const next = compute()
        if (next === painted) return
        painted = next
        context.renderer.setTerminalTitle(next)
      } catch {
        // Renderer destroyed or data not ready yet: try again on the next tick.
      }
    }

    const stop = data.listen(({ details: event }) => {
      switch (event.type) {
        case "session.status": {
          const { sessionID, status } = event.data
          statusBySession.set(sessionID, status.type)
          if (status.type === "idle") {
            permissions.delete(sessionID)
            forms.delete(sessionID)
          }
          break
        }
        case "session.idle":
          statusBySession.set(event.data.sessionID, "idle")
          permissions.delete(event.data.sessionID)
          forms.delete(event.data.sessionID)
          break
        case "session.retry.scheduled":
          statusBySession.set(event.data.sessionID, "retry")
          break
        case "session.step.started":
          statusBySession.set(event.data.sessionID, "busy")
          break
        case "permission.asked":
          add(permissions, event.data.sessionID, event.data.id)
          break
        case "permission.replied":
          remove(permissions, event.data.sessionID, event.data.requestID)
          break
        case "form.created":
          add(forms, event.data.form.sessionID, event.data.form.id)
          break
        case "form.replied":
        case "form.cancelled":
          remove(forms, event.data.sessionID, event.data.id)
          break
        case "session.deleted":
          statusBySession.delete(event.data.sessionID)
          permissions.delete(event.data.sessionID)
          forms.delete(event.data.sessionID)
          break
        default:
          return
      }
      paint()
    })

    // Route changes (switching sessions/tabs) and title updates are not all
    // events, so also repaint on a cheap timer; paint() is a no-op if unchanged.
    const timer = setInterval(paint, REPAINT_MS)
    paint()

    return () => {
      clearInterval(timer)
      stop()
      try {
        context.renderer.setTerminalTitle("")
      } catch {}
    }
  },
})
