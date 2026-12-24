// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it } from "vitest"
import { useFrameRoom } from "./use-frame-room"

const CARD_HEIGHT = 400
const fullHeight = window.innerHeight

/** The page resizes the frame, as it does a moment after the prompt reports a height. */
const resizeFrame = (height: number) =>
  act(() => {
    window.innerHeight = height
    window.dispatchEvent(new Event("resize"))
  })

beforeEach(() => {
  window.innerHeight = CARD_HEIGHT
})
afterEach(() => {
  cleanup()
  window.innerHeight = fullHeight
})

it("opens a list once the frame has grown, as far as a short window lets it", () => {
  const { result } = renderHook(() => useFrameRoom())
  act(() => result.current.selectProps("vault").onOpenChange(true))
  expect(result.current.minHeight).toBe(600)
  expect(result.current.selectProps("vault").open).toBe(false)

  resizeFrame(CARD_HEIGHT + 100)
  expect(result.current.selectProps("vault").open).toBe(true)
})

it("gives the room back when a second press takes the place of one that still waits", async () => {
  const { result } = renderHook(() => useFrameRoom())
  act(() => result.current.selectProps("vault").onOpenChange(true))
  act(() => result.current.optionsProps.onOpenChange(true))

  resizeFrame(600)
  expect(result.current.selectProps("vault").open).toBe(false)
  expect(result.current.optionsProps.open).toBe(true)
  await waitFor(() => expect(result.current.minHeight).toBe(0))
})
