// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { GeneratorView } from "./generator-view"

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async () => null,
}))

beforeEach(() => {
  fakeBrowser.reset()
})
afterEach(cleanup)

describe("generator view", () => {
  it("takes the focus to its title as it opens", async () => {
    render(
      <GeneratorView
        onBack={() => {}}
        onHistory={() => {}}
        onUnlock={() => {}}
      />,
    )

    const title = await screen.findByRole("heading", { name: "Generator" })
    await waitFor(() => expect(document.activeElement).toBe(title))
  })
})
