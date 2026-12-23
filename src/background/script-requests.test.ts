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
  it("adds its listeners as the worker starts and removes them soon after", () => {
    start()
    expect(listenerCount()).toBe(3)
    vi.advanceTimersByTime(WATCH_AFTER_START_MS)
    expect(listenerCount()).toBe(0)
  })

  it("watches from each notice for its full time, with one listener per event", () => {
    const requests = start()
    vi.advanceTimersByTime(WATCH_AFTER_START_MS)
    requests.watch()
    vi.advanceTimersByTime(WATCH_MS - 1000)
    requests.watch()
    expect(listenerCount()).toBe(3)
    vi.advanceTimersByTime(WATCH_MS - 1)
    expect(listenerCount()).toBe(3)
    vi.advanceTimersByTime(1)
    expect(listenerCount()).toBe(0)
  })

  it("does not shorten a longer watch", () => {
    const requests = start()
    requests.watch()
    requests.watch(1000)
    vi.advanceTimersByTime(1000)
    expect(listenerCount()).toBe(3)
  })
})
