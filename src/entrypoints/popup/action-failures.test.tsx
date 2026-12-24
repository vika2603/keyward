// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { Toaster } from "@/components/ui/toast"
import { RequestError } from "@/lib/messaging"
import type { VaultInfo } from "@/lib/providers/types"
import { AddView } from "./add-view"
import { RepromptForm } from "./detail/detail-parts"
import { OneTimeCodeField } from "./detail/one-time-code-field"
import { PasswordField } from "./detail/password-field"
import { EditView } from "./edit-view"

/** What the popup asks the background, and how the test answers. */
const background = vi.hoisted(() => ({
  requests: [] as [string, unknown][],
  answer: (_type: string, _payload: unknown): unknown => null,
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string, payload: unknown) => {
    background.requests.push([type, payload])
    return background.answer(type, payload)
  },
}))

const PERSONAL: VaultInfo = {
  id: "bw",
  kind: "bitwarden",
  label: "Personal",
  status: "ready",
}

const requested = (type: string) =>
  background.requests.filter(([each]) => each === type)

function renderInPopup(view: ReactNode) {
  render(<Toaster>{view}</Toaster>)
}

/** The toast that shows `text`, or null when the text shows elsewhere or not at all. */
async function toastWith(text: string): Promise<Element | null> {
  const shown = await screen.findByText(text)
  return shown.closest('[data-slot="toast"]')
}

/** Answers the requests the add view makes before anything is typed. */
function answerAddView(saveLogin: () => Promise<null>) {
  background.answer = (type) => {
    switch (type) {
      case "popup.noteTargets":
        return []
      case "popup.state":
        return { page: { url: "https://example.com/login" }, vaults: [] }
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
  fireEvent.change(await screen.findByLabelText("Username"), {
    target: { value: "alice" },
  })
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "correct horse" },
  })
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Save" }).hasAttribute("disabled"),
    ).toBe(false),
  )
}

beforeEach(() => {
  fakeBrowser.reset()
  background.requests = []
})
afterEach(cleanup)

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
    fireEvent.click(screen.getByRole("button", { name: "Copy password" }))
    expect(await screen.findByText("Not saved")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Copy password" })).toBeNull()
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
    fireEvent.click(screen.getByRole("button", { name: "Copy password" }))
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
      fireEvent.click(
        screen.getByRole("button", { name: "Copy verification code" }),
      )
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

    fireEvent.click(screen.getByRole("button", { name: "Save" }))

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
    const save = screen.getByRole("button", { name: "Save" })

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
    fireEvent.change(field, { target: { value: "guess" } })

    fireEvent.click(screen.getByRole("button", { name: "View" }))
    expect(await toastWith("The master password is not correct.")).toBeNull()

    failure = new RequestError("Offline", "network")
    fireEvent.click(screen.getByRole("button", { name: "View" }))
    expect(await toastWith("Can't reach the server.")).not.toBeNull()
    expect(screen.queryByText("The master password is not correct.")).toBeNull()
  })
})
