// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Toaster } from "@/components/ui/toast"
import { t } from "@/lib/i18n"
import { RequestError } from "@/lib/messaging"
import type { LoginSummary, VaultInfo } from "@/lib/providers/types"
import { CredentialsEditView } from "./credentials-edit-view"

/** What the view asks the background, and how the test answers. */
const background = vi.hoisted(() => ({
  requests: [] as [string, unknown][],
  answer: (_type: string): Promise<unknown> => new Promise(() => {}),
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: (type: string, payload: unknown) => {
    background.requests.push([type, payload])
    return background.answer(type)
  },
}))

const PASSWORDS: VaultInfo = {
  id: "apple",
  kind: "apple",
  label: "Passwords",
  status: "ready",
}
const LOGIN: LoginSummary = {
  id: "login",
  username: "alice",
  title: "example.com",
}

const requested = (type: string) =>
  background.requests.filter(([each]) => each === type)

function renderEdit(
  onDone: (login: LoginSummary) => void = () => {},
  vault = PASSWORDS,
) {
  render(
    <Toaster>
      <CredentialsEditView
        vault={vault}
        login={LOGIN}
        onDone={onDone}
        onCancel={() => {}}
      />
    </Toaster>,
  )
}

function formOf(element: HTMLElement): HTMLFormElement {
  const form = element.closest("form")
  if (!form) throw new Error("The field is outside the form")
  return form
}

/** The toast that shows `text`, or null when the text shows elsewhere or not at all. */
async function toastWith(text: string): Promise<Element | null> {
  const shown = await screen.findByText(text)
  return shown.closest('[data-slot="toast"]')
}

beforeEach(() => {
  background.requests = []
  // The Mac waits for Touch ID, which the test never gives unless it answers.
  background.answer = () => new Promise(() => {})
})
afterEach(cleanup)

describe("Passwords login edit", () => {
  it("keeps the focus in the password field while a change sent with Enter waits for the Mac", async () => {
    renderEdit()
    const password = screen.getByLabelText("New password")
    fireEvent.change(password, { target: { value: "correct horse" } })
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
    fireEvent.change(password, { target: { value: "correct horse" } })
    const form = formOf(password)

    await act(async () => {
      fireEvent.submit(form)
      fireEvent.submit(form)
    })

    expect(requested("popup.updatePassword")).toHaveLength(1)
  })

  it("sends nothing and says so when the username changes without a new password", async () => {
    renderEdit()
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "bob" },
    })
    const key = screen.getByLabelText(t("popup.edit.codeKey"))
    fireEvent.change(key, { target: { value: "JBSWY3DPEHPK3PXP" } })

    fireEvent.submit(formOf(key))

    expect(await toastWith(t("error.apple.usernameUnchanged"))).not.toBeNull()
    expect(background.requests).toEqual([])
  })

  it("goes on from the changed login when the password is saved and the key is not", async () => {
    background.answer = async (type) => {
      if (type === "popup.updatePassword") return { loginId: "renewed" }
      throw new RequestError("Unreadable key", "invalidCodeKey")
    }
    const onDone = vi.fn()
    renderEdit(onDone)
    const password = screen.getByLabelText("New password")
    fireEvent.change(password, { target: { value: "correct horse" } })
    fireEvent.change(screen.getByLabelText(t("popup.edit.codeKey")), {
      target: { value: "not a key" },
    })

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
