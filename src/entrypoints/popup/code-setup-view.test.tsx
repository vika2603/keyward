// @vitest-environment happy-dom

import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import {
  findButton,
  getButton,
  render,
} from "@/components/keyward/test-support"
import { CodeSetupView } from "./code-setup-view"
import { background, PERSONAL, requested } from "./test-support"

describe("setting up a verification code", () => {
  it("replaces a login's code only once the dialog is confirmed", async () => {
    background.answer = (type) => {
      if (type !== "popup.codeSetup") return null
      return {
        host: "example.com",
        apple: false,
        vaults: [
          {
            ...PERSONAL,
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
    }
    render(<CodeSetupView onBack={() => {}} onConnect={() => {}} />)
    const replace = await findButton("Replace")

    replace.focus()
    fireEvent.click(replace, { detail: 1 })
    fireEvent.click(replace, { detail: 2 })
    const question = await screen.findByRole("alertdialog", {
      name: "Replace the verification code of alice?",
    })
    expect(requested("popup.setUpCode")).toHaveLength(0)

    fireEvent.click(within(question).getByRole("button", { name: "Replace" }))

    await waitFor(() =>
      expect(requested("popup.setUpCode")).toEqual([
        ["popup.setUpCode", { vaultId: "bw", loginId: "alice" }],
      ]),
    )
    // The list, and with it the focused Replace, gives way to the result.
    await waitFor(() => expect(document.activeElement).toBe(getButton("Done")))
  })
})
