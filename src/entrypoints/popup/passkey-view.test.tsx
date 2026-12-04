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
const background = vi.hoisted(() => ({ requests: [] as string[] }))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: (type: string) => {
    background.requests.push(type)
    if (type === "popup.passkey") return Promise.resolve(PROMPT)
    return new Promise(() => {})
  },
}))

vi.mock("./pop-out", () => ({
  closeIfPopup: () => {},
  holdPopupPort: () => {},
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

describe("passkey view", () => {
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
