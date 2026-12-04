// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Toaster } from "@/components/ui/toast"
import { t } from "@/lib/i18n"
import { RequestError } from "@/lib/messaging"
import type { AccountSummary } from "@/lib/providers/bitwarden/bitwarden-provider"
import { BitwardenUnlock } from "./bitwarden-unlock"

/** How the background answers the view; each test sets it. */
const background = vi.hoisted(() => ({
  answer: async (_type: string): Promise<unknown> => null,
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string) => background.answer(type),
}))

const LOCKED: AccountSummary = {
  id: "alice",
  vaultId: "bitwarden:alice",
  email: "alice@example.com",
  server: "https://vault.bitwarden.com",
  name: "",
  label: "alice@example.com",
  labelLines: ["alice@example.com"],
  unlocked: false,
}

/** Answers with one locked account, and an unlock with `unlock`. */
function answerUnlock(unlock: () => Promise<unknown>) {
  background.answer = async (type) => {
    if (type === "bitwarden.accounts") return [LOCKED]
    if (type === "bitwarden.unlock") return unlock()
    // Without the other ways to unlock, their buttons stay out.
    throw new RequestError("Unsupported", "unsupported")
  }
}

/** Renders the view, types a master password and returns the field and the Unlock button. */
async function typedPassword() {
  render(
    <Toaster>
      <BitwardenUnlock onUnlocked={() => {}} onSignIn={() => {}} />
    </Toaster>,
  )
  const password = await screen.findByLabelText(t("unlock.masterPassword"))
  fireEvent.change(password, { target: { value: "wrong" } })
  const submit = screen.getByRole("button", { name: t("unlock.unlock") })
  return { password, submit }
}

afterEach(cleanup)

describe("Bitwarden unlock", () => {
  it("shows why its accounts did not load in the view itself", async () => {
    background.answer = async () => {
      throw new RequestError("Offline", "network")
    }
    render(
      <Toaster>
        <BitwardenUnlock onUnlocked={() => {}} onSignIn={() => {}} />
      </Toaster>,
    )

    const shown = await screen.findByText("Can't reach the server.")
    // A toast alone would leave the view empty once it is gone.
    expect(shown.closest('[data-slot="toast"]')).toBeNull()
  })

  it("titles the view as its page's heading", async () => {
    answerUnlock(() => new Promise(() => {}))
    render(<BitwardenUnlock onUnlocked={() => {}} onSignIn={() => {}} />)

    expect(
      await screen.findByRole("heading", { level: 1, name: t("unlock.title") }),
    ).toBeTruthy()
  })

  it("marks a wrong master password invalid and points the field at the message", async () => {
    answerUnlock(async () => {
      throw new RequestError("Wrong", "bitwarden.wrongPassword")
    })
    const { password, submit } = await typedPassword()
    expect(password.getAttribute("aria-invalid")).toBeNull()

    fireEvent.click(submit)

    await waitFor(() =>
      expect(password.getAttribute("aria-invalid")).toBe("true"),
    )
    const message = document.getElementById(
      password.getAttribute("aria-describedby") ?? "",
    )
    expect(message?.textContent).toBe(t("error.bitwarden.wrongPassword"))
  })

  it("keeps the focus on Unlock while the unlock runs", async () => {
    answerUnlock(() => new Promise(() => {}))
    const { submit } = await typedPassword()

    // A click on the button moves the focus to it, which a fired click does not.
    submit.focus()
    fireEvent.click(submit)

    await waitFor(() => expect(submit.getAttribute("aria-busy")).toBe("true"))
    expect(submit.matches(":disabled")).toBe(false)
    expect(document.activeElement).toBe(submit)
  })
})
