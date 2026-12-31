// @vitest-environment happy-dom

import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  changeValue,
  renderWithToasts,
} from "@/components/keyward/test-support"
import { t } from "@/lib/i18n"
import { RequestError } from "@/lib/messaging"
import { passwordsAccount } from "@/lib/providers/test-support"
import type { LoginSummary } from "@/lib/providers/types"
import { CredentialsEditView } from "./credentials-edit-view"
import { background, requested, toastWith } from "./test-support"

const PASSWORDS = passwordsAccount()
const LOGIN: LoginSummary = {
  id: "login",
  username: "alice",
  title: "example.com",
}

function renderEdit(
  onDone: (login: LoginSummary) => void = () => {},
  vault = PASSWORDS,
) {
  renderWithToasts(
    <CredentialsEditView
      vault={vault}
      login={LOGIN}
      onDone={onDone}
      onCancel={() => {}}
    />,
  )
}

function formOf(element: HTMLElement): HTMLFormElement {
  const form = element.closest("form")
  if (!form) throw new Error("The field is outside the form")
  return form
}

beforeEach(() => {
  // The Mac waits for Touch ID, which the test never gives unless it answers.
  background.answer = () => new Promise(() => {})
})

describe("Passwords login edit", () => {
  it("keeps the focus in the password field while a change sent with Enter waits for the Mac", async () => {
    renderEdit()
    const password = screen.getByLabelText("New password")
    changeValue(password, "correct horse")
    password.focus()

    fireEvent.submit(formOf(password))

    await waitFor(() => expect(password.hasAttribute("readonly")).toBe(true))
    expect(password.matches(":disabled")).toBe(false)
    expect(document.activeElement).toBe(password)
  })

  it("hides key setup when the helper cannot handle it", () => {
    renderEdit(undefined, { ...PASSWORDS, setsUpCodeInApp: false })
    expect(screen.queryByLabelText(t("popup.edit.codeKey"))).toBeNull()
  })

  it("sends a new password once when the form is sent twice before it renders again", async () => {
    renderEdit()
    const password = screen.getByLabelText("New password")
    changeValue(password, "correct horse")
    const form = formOf(password)

    await act(async () => {
      fireEvent.submit(form)
      fireEvent.submit(form)
    })

    expect(requested("popup.updatePassword")).toHaveLength(1)
  })

  it("does not claim a password change that the helper could not verify", async () => {
    background.answer = async () => ({ loginId: LOGIN.id, confirmed: false })
    renderEdit()
    const password = screen.getByLabelText("New password")
    changeValue(password, "sample password")
    fireEvent.submit(formOf(password))

    expect(await toastWith(t("error.apple.saveUnconfirmed"))).not.toBeNull()
    expect(screen.queryByText(t("popup.detail.passwordUpdated"))).toBeNull()
  })

  it("sends nothing and says so when the username changes without a new password", async () => {
    renderEdit()
    changeValue(screen.getByLabelText("Username"), "bob")
    const key = screen.getByLabelText(t("popup.edit.codeKey"))
    changeValue(key, "JBSWY3DPEHPK3PXP")

    fireEvent.submit(formOf(key))

    expect(await toastWith(t("error.apple.usernameUnchanged"))).not.toBeNull()
    expect(background.requests).toEqual([])
  })

  it("goes on from the changed login when the password is saved and the key is not", async () => {
    background.answer = async (type) => {
      if (type === "popup.updatePassword")
        return { loginId: "renewed", confirmed: true }
      throw new RequestError("Unreadable key", "invalidCodeKey")
    }
    const onDone = vi.fn()
    renderEdit(onDone)
    const password = screen.getByLabelText("New password")
    changeValue(password, "correct horse")
    changeValue(screen.getByLabelText(t("popup.edit.codeKey")), "not a key")

    fireEvent.submit(formOf(password))

    await waitFor(() => expect(onDone).toHaveBeenCalledOnce())
    expect(onDone).toHaveBeenCalledWith(
      expect.objectContaining({ id: "renewed", username: "alice" }),
    )
    expect(requested("popup.setUpLoginCode")).toEqual([
      [
        "popup.setUpLoginCode",
        { vaultId: PASSWORDS.id, loginId: "renewed", key: "not a key" },
      ],
    ])
    expect(await toastWith(t("popup.detail.passwordUpdated"))).not.toBeNull()
    expect(await toastWith(t("error.invalidCodeKey"))).not.toBeNull()
  })
})
