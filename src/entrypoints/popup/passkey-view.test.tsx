// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PasskeyPromptView } from "@/lib/passkeys/types"
import { PasskeyView } from "./passkey-view"

const PROMPT: PasskeyPromptView = {
  kind: "create",
  rpId: "example.com",
  rpName: "Example",
  origin: "https://example.com",
  passkeys: [],
  userName: "alice@example.com",
  saveTargets: [
    {
      vault: {
        id: "bitwarden:home",
        kind: "bitwarden",
        label: "Home",
        status: "ready",
      },
      existingLogins: [
        { id: "login", title: "Example", username: "alice@example.com" },
      ],
    },
  ],
  lockedVaults: [],
  offersPasswords: false,
}

/** What the view asks the background; a passkey it saves is never answered. */
const background = vi.hoisted(() => ({
  requests: [] as string[],
  prompt: null as PasskeyPromptView | null,
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: (type: string) => {
    background.requests.push(type)
    if (type === "popup.passkey")
      return Promise.resolve(background.prompt ?? PROMPT)
    return new Promise(() => {})
  },
}))

vi.mock("./pop-out", () => ({
  closeIfPopup: () => {},
  holdPopupPort: () => {},
}))

beforeEach(() => {
  background.requests = []
  background.prompt = null
  // Site icons come from the browser's favicon cache, which a test does not have.
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No favicons"))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("passkey view", () => {
  it("separates the system handoff from the saved account and keeps its opaque ID available", async () => {
    const userName = "0123456789abcdef0123456789abcdef"
    background.prompt = {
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
    }
    render(<PasskeyView onConnect={() => {}} />)
    const account = await screen.findByText("Alice")
    expect(account.title).toBe(userName)
    expect(account.closest("section")?.querySelectorAll("button")).toHaveLength(
      1,
    )
    const system = screen.getByRole("button", { name: /Passwords/ })
    expect(system.closest("footer")).not.toBeNull()
    fireEvent.click(system)
    expect(background.requests.at(-1)).toBe("popup.fallbackPasskey")
  })

  it("keeps the focus on the chosen place while the passkey is saved, and saves it once", async () => {
    render(<PasskeyView onConnect={() => {}} />)
    const saveAsNew = await screen.findByRole("button", {
      name: /Save as new login/,
    })
    const addToLogin = screen.getByRole("button", { name: /Add to/ })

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
    expect(
      background.requests.filter(
        (type) => type === "popup.answerPasskeyCreate",
      ),
    ).toHaveLength(1)
  })
})
