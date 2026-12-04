// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Toaster } from "@/components/ui/toast"
import { RequestError } from "@/lib/messaging"
import { BitwardenUnlock } from "./bitwarden-unlock"

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async () => {
    throw new RequestError("Offline", "network")
  },
}))

afterEach(cleanup)

describe("Bitwarden unlock", () => {
  it("shows why its accounts did not load in the view itself", async () => {
    render(
      <Toaster>
        <BitwardenUnlock onUnlocked={() => {}} onSignIn={() => {}} />
      </Toaster>,
    )

    const shown = await screen.findByText("Can't reach the server.")
    // A toast alone would leave the view empty once it is gone.
    expect(shown.closest('[data-slot="toast"]')).toBeNull()
  })
})
