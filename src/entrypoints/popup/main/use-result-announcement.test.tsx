// @vitest-environment happy-dom
import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Announcer } from "@/components/keyward/announcer"
import { useResultAnnouncement } from "./use-result-announcement"

function Results({
  search,
  count,
  unsearched,
}: {
  search: string
  count: number
  unsearched?: readonly string[]
}) {
  useResultAnnouncement(search, count, unsearched)
  return null
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("search result announcement", () => {
  it("names a vault that failed to load after the count it is missing from", () => {
    render(
      <>
        <Results search="o" count={0} unsearched={["Work"]} />
        <Announcer />
      </>,
    )

    act(() => vi.advanceTimersByTime(500))

    expect(screen.getByRole("status").textContent).toBe(
      "Nothing matches “o”. Work couldn't be searched.",
    )
  })
})
