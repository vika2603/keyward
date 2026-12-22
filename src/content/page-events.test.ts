// @vitest-environment happy-dom
import { expect, it, vi } from "vitest"
import { ContentScriptContext } from "wxt/utils/content-script-context"
import { PageEvents } from "./page-events"

it("removes obsolete shadow listeners and reattaches once if a form returns", () => {
  const ctx = new ContentScriptContext("page-events-test")
  const host = document.createElement("div")
  const root = host.attachShadow({ mode: "closed" })
  const input = document.createElement("input")
  root.append(input)
  document.body.append(host)
  const events = new PageEvents(ctx)
  const handle = vi.fn()
  try {
    events.on("input", handle, { capture: true })
    events.watchFields([input])
    events.watchFields([input])
    input.dispatchEvent(new Event("input"))
    expect(handle).toHaveBeenCalledOnce()
    host.remove()
    events.watchFields([])
    input.dispatchEvent(new Event("input"))
    expect(handle).toHaveBeenCalledOnce()
    document.body.append(host)
    events.watchFields([input])
    input.dispatchEvent(new Event("input"))
    expect(handle).toHaveBeenCalledTimes(2)
  } finally {
    host.remove()
    ctx.abort()
  }
})
