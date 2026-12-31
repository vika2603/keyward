// @vitest-environment happy-dom

import { fireEvent, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import {
  findButton,
  getButton,
  render,
} from "@/components/keyward/test-support"
import type { PasskeyPromptView } from "@/lib/passkeys/types"
import { bitwardenAccount } from "@/lib/providers/test-support"
import { PasskeyView } from "./passkey-view"
import { background, requested } from "./test-support"

const PROMPT: PasskeyPromptView = {
  kind: "create",
  rpId: "example.com",
  rpName: "Example",
  origin: "https://example.com",
  passkeys: [],
  userName: "alice@example.com",
  saveTargets: [
    {
      vault: bitwardenAccount("bitwarden:home", "Home"),
      existingLogins: [
        { id: "login", title: "Example", username: "alice@example.com" },
      ],
    },
  ],
  lockedVaults: [],
  offersPasswords: false,
}

vi.mock("./pop-out", () => ({
  closeIfPopup: () => {},
  holdPopupPort: () => {},
}))

function showPrompt(prompt: PasskeyPromptView) {
  background.answer = (type) =>
    type === "popup.passkey" ? prompt : new Promise<never>(() => {})
  render(<PasskeyView onConnect={() => {}} />)
}

describe("passkey view", () => {
  it("separates the system handoff from the saved account and keeps its opaque ID available", async () => {
    const userName = "0123456789abcdef0123456789abcdef"
    showPrompt({
      ...PROMPT,
      kind: "get",
      offersPasswords: true,
      saveTargets: [],
      passkeys: [
        {
          userName,
          userDisplayName: "Alice",
          credentialId: "key",
          loginId: "entry",
          vaultId: "home",
          vaultName: "Home",
          rpId: "example.com",
          itemName: "Example",
          creationDate: "",
        },
      ],
    })
    const account = await screen.findByText("Alice")
    expect(account.title).toBe(userName)
    expect(account.closest("section")?.querySelectorAll("button")).toHaveLength(
      1,
    )
    const system = getButton(/Passwords/)
    expect(system.closest("footer")).not.toBeNull()
    fireEvent.click(system)
    expect(requested("popup.fallbackPasskey")).toHaveLength(1)
  })

  it("keeps the focus on the chosen place while the passkey is saved, and saves it once", async () => {
    showPrompt(PROMPT)
    const saveAsNew = await findButton(/Save as new login/)
    const addToLogin = getButton(/Add to/)

    // A click on the row moves the focus to it, which a fired click does not.
    saveAsNew.focus()
    fireEvent.click(saveAsNew)
    await waitFor(() =>
      expect(saveAsNew.getAttribute("aria-busy")).toBe("true"),
    )
    fireEvent.click(saveAsNew)

    expect(saveAsNew.matches(":disabled")).toBe(false)
    expect(document.activeElement).toBe(saveAsNew)
    expect(addToLogin.matches(":disabled")).toBe(true)
    expect(requested("popup.answerPasskeyCreate")).toEqual([
      [
        "popup.answerPasskeyCreate",
        { vaultId: "bitwarden:home", loginId: null },
      ],
    ])
  })
})
