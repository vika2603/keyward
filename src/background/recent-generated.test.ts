import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  forgetGenerated,
  recallGenerated,
  rememberGenerated,
} from "./recent-generated"

const page = new URL("https://accounts.example.com/register?step=1#password")

beforeEach(() => {
  fakeBrowser.reset()
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"))
})
afterEach(() => vi.useRealTimers())

describe("recent generated passwords", () => {
  it("keeps concurrent tab writes and forgets only the closed tab", async () => {
    await Promise.all([
      rememberGenerated(1, "example.com", page, "first", false),
      rememberGenerated(2, "example.com", page, "second", true),
    ])
    expect(await recallGenerated(1, "example.com")).toMatchObject({
      password: "first",
      pageKey: "https://accounts.example.com/register",
    })
    await forgetGenerated(1)
    expect(await recallGenerated(1, "example.com")).toBeNull()
    expect(await recallGenerated(2, "example.com")).toMatchObject({
      password: "second",
      filled: true,
    })
  })

  it("keeps the filled status only for the same site and password", async () => {
    await rememberGenerated(1, "example.com", page, "first", true)
    await rememberGenerated(1, "example.com", page, "first", false)
    expect(await recallGenerated(1, "example.com")).toMatchObject({
      filled: true,
    })
    await rememberGenerated(1, "example.com", page, "second", false)
    expect(await recallGenerated(1, "example.com")).toMatchObject({
      filled: false,
    })
    await rememberGenerated(1, "example.com", page, "second", true)
    await rememberGenerated(1, "other.com", page, "second", false)
    expect(await recallGenerated(1, "other.com")).toMatchObject({
      filled: false,
    })
  })

  it("isolates sites and expires after the original ten-minute boundary", async () => {
    await rememberGenerated(1, "example.com", page, "first", true)
    expect(await recallGenerated(1, "other.com")).toBeNull()
    vi.advanceTimersByTime(10 * 60_000)
    expect(await recallGenerated(1, "example.com")).toMatchObject({
      password: "first",
    })
    vi.advanceTimersByTime(1)
    expect(await recallGenerated(1, "example.com")).toBeNull()
  })
})
