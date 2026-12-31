// @vitest-environment happy-dom

import { fireEvent, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { HttpAuthView as Challenge } from "@/background/api"
import {
  changeValue,
  findButton,
  getButton,
  render,
} from "@/components/keyward/test-support"
import { bitwardenAccount } from "@/lib/providers/test-support"
import { HttpAuthView } from "./http-auth-view"
import { background, requested } from "./test-support"

const CHALLENGE: Challenge = {
  requestId: "request",
  host: "192.168.1.1",
  encrypted: true,
  refusedUsername: null,
  vaults: [
    {
      ...bitwardenAccount("bitwarden:home", "Home"),
      logins: [
        { id: "admin", username: "admin", title: "Router Admin" },
        { id: "guest", username: "guest", title: "Router Guest" },
      ],
    },
  ],
}

vi.mock("./pop-out", () => ({
  closeIfPopup: () => {},
  holdPopupPort: () => {},
}))

describe("HTTP sign-in view", () => {
  beforeEach(() => {
    background.answer = (type) =>
      type === "popup.httpAuth" ? CHALLENGE : new Promise<never>(() => {})
  })

  it("keeps the focus on the chosen login while it is sent, and sends it once", async () => {
    render(<HttpAuthView onConnect={() => {}} />)
    const admin = await findButton(/Router Admin/)
    const guest = getButton(/Router Guest/)

    // A click on the row moves the focus to it, which a fired click does not.
    admin.focus()
    fireEvent.click(admin)
    await waitFor(() => expect(admin.getAttribute("aria-busy")).toBe("true"))
    fireEvent.click(admin)

    expect(admin.matches(":disabled")).toBe(false)
    expect(document.activeElement).toBe(admin)
    expect(guest.matches(":disabled")).toBe(true)
    expect(requested("popup.answerHttpAuth")).toEqual([
      [
        "popup.answerHttpAuth",
        { requestId: "request", vaultId: "bitwarden:home", loginId: "admin" },
      ],
    ])
  })

  it("keeps the focus on Sign in while a typed login is sent", async () => {
    render(<HttpAuthView onConnect={() => {}} />)
    changeValue(await screen.findByLabelText("Username"), "admin")
    const submit = getButton("Sign in")

    submit.focus()
    fireEvent.click(submit)

    await waitFor(() => expect(submit.getAttribute("aria-busy")).toBe("true"))
    expect(submit.matches(":disabled")).toBe(false)
    expect(document.activeElement).toBe(submit)
  })
})
