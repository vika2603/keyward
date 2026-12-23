import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { announceChanges, BURST_GAP_MS } from "./announcements"

const publish = vi.fn()
const onSettled = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
})

afterEach(() => {
  vi.useRealTimers()
})

it("publishes a change that comes alone at once, and only once", async () => {
  const announce = announceChanges(publish, onSettled)
  announce()
  expect(publish).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(BURST_GAP_MS)
  expect(publish).toHaveBeenCalledTimes(1)
  announce()
  expect(publish).toHaveBeenCalledTimes(2)
})

it("publishes the changes that follow it together, once they stop", async () => {
  const announce = announceChanges(publish, onSettled)
  for (let change = 0; change < 5; change++) {
    announce()
    await vi.advanceTimersByTimeAsync(BURST_GAP_MS - 1)
  }
  expect(publish).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(publish).toHaveBeenCalledTimes(2)
})

it("reports the vaults as settled once after a burst, and after a change that comes alone", async () => {
  const announce = announceChanges(publish, onSettled)
  announce()
  announce()
  expect(onSettled).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(BURST_GAP_MS)
  expect(onSettled).toHaveBeenCalledTimes(1)
  announce()
  await vi.advanceTimersByTimeAsync(BURST_GAP_MS)
  expect(onSettled).toHaveBeenCalledTimes(2)
})
