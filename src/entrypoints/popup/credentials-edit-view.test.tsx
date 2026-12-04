// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { CredentialsEditView } from "./credentials-edit-view"

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  // The Mac waits for Touch ID, which the test never gives.
  callBackground: () => new Promise(() => {}),
}))

afterEach(cleanup)

describe("Passwords login edit", () => {
  it("keeps the focus in the password field while a change sent with Enter waits for the Mac", async () => {
    render(
      <CredentialsEditView
        vault={{
          id: "apple",
          kind: "apple",
          label: "Passwords",
          status: "ready",
        }}
        login={{ id: "login", username: "alice", title: "example.com" }}
        onDone={() => {}}
        onCancel={() => {}}
      />,
    )
    const password = screen.getByLabelText("New password")
    fireEvent.change(password, { target: { value: "correct horse" } })
    password.focus()

    const form = password.closest("form")
    if (!form) throw new Error("The password field is outside the form")
    fireEvent.submit(form)

    await waitFor(() => expect(password.hasAttribute("readonly")).toBe(true))
    expect(password.matches(":disabled")).toBe(false)
    expect(document.activeElement).toBe(password)
  })
})
