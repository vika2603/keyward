// @vitest-environment happy-dom

import { screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  mockBackground,
  renderWithToasts,
} from "@/components/keyward/test-support"
import { RequestError } from "@/lib/messaging"
import { ApplePairing } from "./apple-pairing"

/** How the test answers what the view asks the background. */
const background = {
  answer: (_type: string): unknown => null,
}

mockBackground(async (type) => background.answer(type))

beforeEach(() => {
  fakeBrowser.reset()
  // The view holds a port open while it shows; only closing it is used.
  vi.spyOn(fakeBrowser.runtime, "connect").mockReturnValue({
    disconnect: () => {},
  } as unknown as Browser.runtime.Port)
})

describe("Passwords pairing", () => {
  it("says once that the helper cannot be reached", async () => {
    background.answer = (type) => {
      if (type === "apple.startPairing")
        throw new RequestError("Unavailable", "apple.unavailable")
      if (type === "apple.state")
        return { phase: "unavailable", problem: "helperStopped" }
      return null
    }
    renderWithToasts(<ApplePairing onPaired={() => {}} onSetUp={() => {}} />)

    await screen.findByText("Can't connect to Passwords.")
    // Gives a toast time to appear, which would show the same sentence a second time.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.getAllByText("Can't connect to Passwords.")).toHaveLength(1)
  })

  it("shows another failure to start pairing as a toast", async () => {
    background.answer = (type) => {
      if (type === "apple.startPairing")
        throw new RequestError("Protocol", "apple.protocol")
      if (type === "apple.state") return { phase: "unpaired" }
      return null
    }
    renderWithToasts(<ApplePairing onPaired={() => {}} onSetUp={() => {}} />)

    const shown = await screen.findByText("Pairing failed.")
    expect(shown.closest('[data-slot="toast"]')).not.toBeNull()
  })
})
