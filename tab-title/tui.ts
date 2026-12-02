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

    // Busy/idle comes from the TUI's session store (data.session.status):
    // `session.status` / `session.idle` events are not delivered to TUI
    // plugins. Events only add what the store lacks: retries and pending
    // permission requests / questions.
    const retrying = new Set<string>()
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

    const running = (sessionID: string) => data.session.status(sessionID) === "running"

    const forget = (sessionID: string) => {
      retrying.delete(sessionID)
      permissions.delete(sessionID)
      forms.delete(sessionID)
    }

    const compute = (): string => {
      const route = context.ui.router.current()
      const fallback = basename((context.location ?? data.location.default()).directory)
      if (route.type !== "session") return `${ICON.idle} ${fallback}`

      const rootID = data.session.root(route.sessionID)
      const family = data.session.family(rootID)
      const ids = family.length > 0 ? family : [rootID]

      let status: Status = "idle"
      if (ids.some(waiting)) status = "paused"
      else if (ids.some((id) => retrying.has(id) && running(id))) status = "retry"
      else if (ids.some(running)) status = "busy"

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
        case "session.retry.scheduled":
          retrying.add(event.data.sessionID)
          break
        case "session.step.first-token":
        case "session.step.ended":
        case "session.step.failed":
          retrying.delete(event.data.sessionID)
          break
        case "session.execution.succeeded":
        case "session.execution.failed":
        case "session.execution.interrupted":
          forget(event.data.sessionID)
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
          forget(event.data.sessionID)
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
