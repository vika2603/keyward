import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  ScriptRequests,
  WATCH_AFTER_START_MS,
  WATCH_MS,
} from "./script-requests"

const EVENTS = ["onBeforeRequest", "onCompleted", "onErrorOccurred"] as const
const listeners = new Set<unknown>()
const listenerCount = () => listeners.size
const start = () =>
  new ScriptRequests({
    onBeforeRequest: () => undefined,
    onCompleted: () => {},
    onErrorOccurred: () => {},
  })

beforeEach(() => {
  vi.useFakeTimers()
  fakeBrowser.reset()
  listeners.clear()
  for (const name of EVENTS) {
    const event = fakeBrowser.webRequest[name]
    vi.spyOn(event, "addListener").mockImplementation((listener: unknown) => {
      listeners.add(listener)
    })
    vi.spyOn(event, "removeListener").mockImplementation(
      (listener: unknown) => {
        listeners.delete(listener)
      },
    )
  }
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("watching script requests", () => {
  it("adds its listeners as the worker starts and removes them soon after", async () => {
    start()
    expect(listenerCount()).toBe(3)
    await vi.advanceTimersByTimeAsync(WATCH_AFTER_START_MS)
    expect(listenerCount()).toBe(0)
  })

  it("watches from each notice for its full time, with one listener per event", async () => {
    const requests = start()
    await vi.advanceTimersByTimeAsync(WATCH_AFTER_START_MS)
    requests.watch()
    await vi.advanceTimersByTimeAsync(WATCH_MS - 1000)
    requests.watch()
    expect(listenerCount()).toBe(3)
    await vi.advanceTimersByTimeAsync(WATCH_MS - 1)
    expect(listenerCount()).toBe(3)
    await vi.advanceTimersByTimeAsync(1)
    expect(listenerCount()).toBe(0)
  })

  it("goes on watching in a worker that starts again before the login is sent", async () => {
    start().watch()
    await vi.advanceTimersByTimeAsync(40_000)
    // The listeners of the worker that stopped.
    listeners.clear()
    start()
    await vi.advanceTimersByTimeAsync(WATCH_MS - 40_000 - 1)
    expect(listenerCount()).toBe(3)
    await vi.advanceTimersByTimeAsync(1)
    expect(listenerCount()).toBe(0)
  })
})
