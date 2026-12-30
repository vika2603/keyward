// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest"
import { OverlayChannel, type OverlayMessage } from "./overlay-protocol"

function setup() {
  const setHeight = vi.fn()
  const channel = new OverlayChannel(window, setHeight)
  const post = (data: OverlayMessage, source: Window | null = window) =>
    channel.receive(new MessageEvent("message", { data, source }))
  return { channel, post, setHeight }
}

describe("overlay channel", () => {
  it("keeps the first filter for a late subscriber and forwards later clears", async () => {
    const { channel, post } = setup()
    const token = "fixture"
    post({ keywardOverlay: token })
    post({
      keywardOverlayQuery: { token: "wrong", query: "", requested: true },
    })
    expect(channel.getQuery().requested).toBe(false)
    post({ keywardOverlayQuery: { token, query: "filter" } })
    await expect(channel.token).resolves.toBe(token)
    expect(channel.getQuery()).toEqual({ value: "filter", requested: false })
    const listener = vi.fn()
    const stop = channel.subscribe("query", listener)
    post({ keywardOverlayQuery: { token, query: "", requested: true } })
    expect(channel.getQuery()).toEqual({ value: "", requested: true })
    expect(listener).toHaveBeenCalledOnce()
    stop()
    post({ keywardOverlayQuery: { token, query: "next" } })
    expect(listener).toHaveBeenCalledOnce()
  })

  it("routes focus, sizes and filters only from the parent for this frame", async () => {
    const { channel, setHeight, post } = setup()
    const focus = vi.fn()
    const stop = channel.subscribe("focus", focus)
    post({ keywardOverlay: "other" }, null)
    post({ keywardOverlayFocus: "fixture" })
    post({ keywardOverlay: "fixture" })
    post({ keywardOverlay: "other" })
    await expect(channel.token).resolves.toBe("fixture")
    post({ keywardOverlayQuery: { token: "other", query: "ignored" } })
    post({ keywardOverlayFocus: "other" })
    post({ keywardOverlayFocus: "fixture" }, null)
    post({ keywardMenuSize: { token: "other", maxHeight: 150 } })
    for (const maxHeight of [-1, Infinity, NaN]) {
      post({ keywardMenuSize: { token: "fixture", maxHeight } })
    }
    expect(channel.getQuery()).toEqual({ value: "", requested: false })
    expect(focus).not.toHaveBeenCalled()
    expect(setHeight).not.toHaveBeenCalled()
    post({ keywardMenuSize: { token: "fixture", maxHeight: 0 } })
    expect(setHeight).toHaveBeenCalledWith(0)
    post({ keywardOverlayFocus: "fixture" })
    stop()
    post({ keywardOverlayFocus: "fixture" })
    expect(focus).toHaveBeenCalledOnce()
  })

  it("reports movement before the first query and stops after unsubscribe", () => {
    const { channel, post } = setup()
    const moved = vi.fn()
    const stop = channel.subscribe("moved", moved)
    post({ keywardOverlayMoved: 1 }, null)
    post({ keywardOverlayMoved: 1 })
    stop()
    post({ keywardOverlayMoved: 1 })
    expect(moved).toHaveBeenCalledOnce()
  })
})
