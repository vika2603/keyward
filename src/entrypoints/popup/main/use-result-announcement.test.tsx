// @vitest-environment happy-dom

import { act, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { Announcer } from "@/components/keyward/announcer"
import { render, renderHook } from "@/components/keyward/test-support"
import { useResultAnnouncement } from "./use-result-announcement"

it("announces settled counts and failed vaults only once across a return to the list", () => {
  vi.useFakeTimers()
  render(<Announcer />)
  const region = screen.getByRole("status")
  const settle = () => act(() => vi.advanceTimersByTime(500))
  const { unmount } = renderHook(() => useResultAnnouncement("ro", 2))
  settle()
  const announcement = region.firstChild
  expect(announcement?.textContent).toBe("Found 2 items.")
  unmount()
  const { rerender } = renderHook(
    (count: number) =>
      useResultAnnouncement("ro", count, count ? [] : ["Work"]),
    { initialProps: 2 },
  )
  settle()
  expect(region.firstChild).toBe(announcement)
  rerender(1)
  settle()
  expect(region.textContent).toBe("Found 1 item.")
  rerender(0)
  settle()
  expect(region.textContent).toBe(
    "Nothing matches “ro”. Work couldn't be searched.",
  )
})
