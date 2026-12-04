// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { HttpAuthView as Challenge } from "@/background/api"
import { HttpAuthView } from "./http-auth-view"

const CHALLENGE: Challenge = {
  requestId: "request",
  host: "192.168.1.1",
  encrypted: true,
  refusedUsername: null,
  vaults: [
    {
      id: "bitwarden:home",
      kind: "bitwarden",
      label: "Home",
      status: "ready",
      logins: [
        { id: "admin", username: "admin", title: "Router Admin" },
        { id: "guest", username: "guest", title: "Router Guest" },
      ],
    },
  ],
}

/** What the view asks the background; a login it sends is never answered. */
const background = vi.hoisted(() => ({ requests: [] as string[] }))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: (type: string) => {
    background.requests.push(type)
    if (type === "popup.httpAuth") return Promise.resolve(CHALLENGE)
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

describe("HTTP sign-in view", () => {
  it("keeps the focus on the chosen login while it is sent, and sends it once", async () => {
    render(<HttpAuthView onConnect={() => {}} />)
    const admin = await screen.findByRole("button", { name: /Router Admin/ })
    const guest = screen.getByRole("button", { name: /Router Guest/ })

    // A click on the row moves the focus to it, which a fired click does not.
    admin.focus()
    fireEvent.click(admin)
    await waitFor(() => expect(admin.getAttribute("aria-busy")).toBe("true"))
    fireEvent.click(admin)

    expect(admin.matches(":disabled")).toBe(false)
    expect(document.activeElement).toBe(admin)
    expect(guest.matches(":disabled")).toBe(true)
    expect(
      background.requests.filter((type) => type === "popup.answerHttpAuth"),
    ).toHaveLength(1)
  })

  it("keeps the focus on Sign in while a typed login is sent", async () => {
    render(<HttpAuthView onConnect={() => {}} />)
    fireEvent.change(await screen.findByLabelText("Username"), {
      target: { value: "admin" },
    })
    const submit = screen.getByRole("button", { name: "Sign in" })

    submit.focus()
    fireEvent.click(submit)

    await waitFor(() => expect(submit.getAttribute("aria-busy")).toBe("true"))
    expect(submit.matches(":disabled")).toBe(false)
    expect(document.activeElement).toBe(submit)
  })
})
