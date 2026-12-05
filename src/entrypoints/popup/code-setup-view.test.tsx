// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CodeSetupView } from "./code-setup-view"

/** What the view asks the background, and the setup it answers with. */
const background = vi.hoisted(() => ({
  requests: [] as string[],
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string) => {
    background.requests.push(type)
    if (type !== "popup.codeSetup") return null
    return {
      host: "example.com",
      apple: false,
      vaults: [
        {
          id: "bw",
          kind: "bitwarden",
          label: "Personal",
          status: "ready",
          logins: [
            {
              id: "alice",
              username: "alice",
              title: "Example",
              host: "example.com",
              hasCode: true,
            },
          ],
        },
      ],
      locked: [],
    }
  },
}))

beforeEach(() => {
  background.requests = []
  // Site icons come from the browser's favicon cache, which a test does not have.
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No favicons"))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("setting up a verification code", () => {
  it("replaces a login's code only once the dialog is confirmed", async () => {
    render(<CodeSetupView onBack={() => {}} onConnect={() => {}} />)
    const replace = await screen.findByRole("button", { name: "Replace" })

    replace.focus()
    fireEvent.click(replace, { detail: 1 })
    fireEvent.click(replace, { detail: 2 })
    const question = await screen.findByRole("alertdialog", {
      name: "Replace the verification code of alice?",
    })
    expect(background.requests).not.toContain("popup.setUpCode")

    fireEvent.click(within(question).getByRole("button", { name: "Replace" }))

    await waitFor(() =>
      expect(background.requests).toContain("popup.setUpCode"),
    )
    expect(
      background.requests.filter((type) => type === "popup.setUpCode"),
    ).toHaveLength(1)
    // The list, and with it the focused Replace, gives way to the result.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Done" }),
      ),
    )
  })
})
