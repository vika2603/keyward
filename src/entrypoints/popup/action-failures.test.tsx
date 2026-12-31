// @vitest-environment happy-dom

import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { describe, expect, it, vi } from "vitest"
import {
  changeValue,
  getButton,
  queryButton,
  render,
} from "@/components/keyward/test-support"
import { Toaster } from "@/components/ui/toast"
import { RequestError } from "@/lib/messaging"
import { AddView } from "./add-view"
import { RepromptForm } from "./detail/detail-parts"
import { OneTimeCodeField } from "./detail/one-time-code-field"
import { PasswordField } from "./detail/password-field"
import { EditView } from "./edit-view"
import { background, PERSONAL, requested, toastWith } from "./test-support"

function renderInPopup(view: ReactNode) {
  render(<Toaster>{view}</Toaster>)
}

/** Answers the requests the add view makes before anything is typed. */
function answerAddView(saveLogin: () => Promise<null>) {
  background.answer = (type) => {
    switch (type) {
      case "popup.noteTargets":
        return []
      case "popup.state":
        return {
          page: { url: "https://example.com/login", host: "example.com" },
          vaults: [],
        }
      case "popup.saveTargets":
        return { targets: [PERSONAL], unsupported: [], defaultTarget: "bw" }
      case "popup.groups":
        throw new RequestError("Unsupported", "unsupported")
      case "popup.saveLogin":
        return saveLogin()
      default:
        return null
    }
  }
}

async function typeLogin() {
  changeValue(await screen.findByLabelText("Username"), "alice")
  changeValue(screen.getByLabelText("Password"), "correct horse")
  await waitFor(() =>
    expect(getButton("Save").hasAttribute("disabled")).toBe(false),
  )
}

describe("popup action failures", () => {
  it("does not replace the clipboard with an empty password", async () => {
    background.answer = () => ({ password: "" })
    renderInPopup(
      <PasswordField
        ids={{ vaultId: "bw", loginId: "login" }}
        confirmsWithSystem={false}
        onPendingChange={() => {}}
      />,
    )
    fireEvent.click(getButton("Copy password"))
    expect(await screen.findByText("Not saved")).toBeTruthy()
    expect(queryButton("Copy password")).toBeNull()
    expect(document.querySelector('[data-slot="toast"]')).toBeNull()
    expect(requested("popup.copyText")).toEqual([])
  })

  it("still reports an ambiguous password read without copying anything", async () => {
    background.answer = () => {
      throw new RequestError("Ambiguous password", "apple.passwordMismatch")
    }
    renderInPopup(
      <PasswordField
        ids={{ vaultId: "apple", loginId: "login" }}
        confirmsWithSystem
        onPendingChange={() => {}}
      />,
    )
    fireEvent.click(getButton("Copy password"))
    expect(
      await toastWith(
        "Couldn't match the password to this login. Check it in the Passwords app.",
      ),
    ).not.toBeNull()
    expect(screen.queryByText("Not saved")).toBeNull()
    expect(requested("popup.copyText")).toEqual([])
  })

  it("refreshes an expired code even before the next countdown tick", async () => {
    const now = Date.now()
    const clock = vi.spyOn(Date, "now").mockReturnValue(now)
    try {
      background.answer = (type) => {
        if (type !== "popup.oneTimeCode") return null
        return Date.now() === now
          ? { code: "111111", expiresAt: now + 500, period: 30 }
          : { code: "222222", expiresAt: now + 30500, period: 30 }
      }
      renderInPopup(
        <OneTimeCodeField
          ids={{ vaultId: "bw", loginId: "login" }}
          confirmsWithSystem={false}
          refreshPaused={false}
        />,
      )
      await screen.findByRole("img")
      clock.mockReturnValue(now + 500)
      fireEvent.click(getButton("Copy verification code"))
      await waitFor(() =>
        expect(requested("popup.copyText")).toEqual([
          ["popup.copyText", { text: "222222", secret: true }],
        ]),
      )
    } finally {
      clock.mockRestore()
    }
  })

  it("shows a failed save of a new login as a toast", async () => {
    answerAddView(() => Promise.reject(new RequestError("Offline", "network")))
    renderInPopup(<AddView onBack={() => {}} onDone={() => {}} />)
    await typeLogin()

    fireEvent.click(getButton("Save"))

    expect(await toastWith("Can't reach the server.")).not.toBeNull()
  })

  it("sends a new login once when Save is pressed again while it saves", async () => {
    let finishSave = () => {}
    answerAddView(
      () =>
        new Promise((resolve) => {
          finishSave = () => resolve(null)
        }),
    )
    const onDone = vi.fn()
    renderInPopup(<AddView onBack={() => {}} onDone={onDone} />)
    await typeLogin()
    const save = getButton("Save")

    // Both presses land before the view renders again, as a fast double press can.
    act(() => {
      save.click()
      save.click()
    })

    expect(requested("popup.saveLogin")).toHaveLength(1)
    expect(save.getAttribute("aria-busy")).toBe("true")
    expect(save.getAttribute("aria-disabled")).toBe("true")
    await act(async () => finishSave())
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce())
  })

  it("leaves the edit view with a toast when the login cannot be loaded", async () => {
    background.answer = (type) => {
      if (type === "popup.editable")
        throw new RequestError("Offline", "network")
      if (type === "popup.folders") return []
      return null
    }
    const onDone = vi.fn()
    renderInPopup(
      <EditView
        vault={PERSONAL}
        login={{ id: "login", username: "alice", title: "Example" }}
        onBack={() => {}}
        onDone={onDone}
      />,
    )

    expect(await toastWith("Can't reach the server.")).not.toBeNull()
    expect(onDone).toHaveBeenCalledOnce()
  })

  it("keeps a wrong master password next to its field and shows other failures as toasts", async () => {
    let failure = new RequestError("Wrong", "bitwarden.wrongPassword")
    background.answer = (type) => {
      if (type === "popup.passReprompt") throw failure
      return null
    }
    renderInPopup(
      <RepromptForm
        vaultId="bw"
        itemId="login"
        hint="Asks again"
        onPassed={() => {}}
      />,
    )
    const field = screen.getByLabelText("Master password")
    changeValue(field, "guess")

    fireEvent.click(getButton("View"))
    expect(await toastWith("The master password is not correct.")).toBeNull()

    failure = new RequestError("Offline", "network")
    fireEvent.click(getButton("View"))
    expect(await toastWith("Can't reach the server.")).not.toBeNull()
    expect(screen.queryByText("The master password is not correct.")).toBeNull()
  })
})
