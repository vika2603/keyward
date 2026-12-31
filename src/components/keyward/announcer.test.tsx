// @vitest-environment happy-dom

import { act, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { render } from "@/components/keyward/test-support"
import { Announcer, announce, lastAnnouncement } from "./announcer"

it("replaces repeated messages and remembers the last one after its own three seconds", () => {
  vi.useFakeTimers()
  render(<Announcer />)
  const region = screen.getByRole("status")
  expect(lastAnnouncement()).toBeNull()
  act(() => announce("Copied"))
  const first = screen.getByText("Copied")
  act(() => {
    vi.advanceTimersByTime(1000)
    announce("Copied")
  })
  expect(screen.getByText("Copied")).not.toBe(first)
  act(() => {
    vi.advanceTimersByTime(2999)
  })
  expect(region.textContent).toBe("Copied")
  act(() => {
    vi.advanceTimersByTime(1)
  })
  expect(region.textContent).toBe("")
  expect(lastAnnouncement()).toBe("Copied")
})
