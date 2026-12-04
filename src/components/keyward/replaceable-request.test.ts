// @vitest-environment happy-dom
import { renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useReplaceableRequest } from "./replaceable-request"

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe("useReplaceableRequest", () => {
  it("takes a request right after the one that waits for a double click", () => {
    const { result } = renderHook(() => useReplaceableRequest())
    expect(result.current.begin()).not.toBeNull()
    vi.advanceTimersByTime(300)
    expect(result.current.begin()).toBeNull()
  })

  it("lets a later request replace the one that waits, whose end then counts for nothing", () => {
    const { result } = renderHook(() => useReplaceableRequest())
    const first = result.current.begin()
    vi.advanceTimersByTime(2000)
    const second = result.current.begin()
    if (first === null || second === null)
      throw new Error("Expected both requests to begin")

    expect(result.current.end(first)).toBe(false)
    expect(result.current.end(second)).toBe(true)
  })

  it("takes the next request at once after the one waited for has ended", () => {
    const { result } = renderHook(() => useReplaceableRequest())
    const first = result.current.begin()
    if (first === null) throw new Error("Expected the request to begin")
    result.current.end(first)
    expect(result.current.begin()).not.toBeNull()
  })
})
