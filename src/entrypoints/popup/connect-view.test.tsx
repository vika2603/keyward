// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { t } from "@/lib/i18n"
import { ConnectView } from "./connect-view"

const call = vi.hoisted(() => vi.fn())
vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: call,
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  call.mockReset()
})

async function openPairing() {
  vi.spyOn(fakeBrowser.runtime, "connect").mockReturnValue({
    disconnect: () => {},
  } as unknown as Browser.runtime.Port)
  const passwords = { kind: "apple", vaultId: "apple", label: "Passwords" }
  const unlock = vi.fn()
  const onDone = vi.fn()
  const onBack = vi.fn()
  let paired = false
  call.mockImplementation(async (type, payload) => {
    switch (type) {
      case "bitwarden.accounts":
        return ["alice", "bob"].map((id) => ({
          id,
          label: id,
          server: "https://vault.bitwarden.com",
          unlocked: false,
        }))
      case "bitwarden.pairableMasterPasswordVaults":
        return paired ? [] : [passwords]
      case "bitwarden.masterPasswordLogins":
        return paired ? [{ ...passwords, loginId: payload.accountId }] : []
      case "apple.startPairing":
        return { phase: "awaitingCode" }
      case "apple.submitCode":
        paired = payload.code === "123456"
        return { phase: paired ? "paired" : "awaitingCode" }
      case "bitwarden.unlockFromVault":
        return unlock(payload)
      default:
        return null
    }
  })
  render(
    <ConnectView
      kind="bitwarden"
      vaultId="bitwarden:bob"
      onDone={onDone}
      onBack={onBack}
    />,
  )
  const button = await screen.findByRole("button", {
    name: t("unlock.fromVault", { vault: "Passwords" }),
  })
  button.focus()
  fireEvent.click(button)
  const code = await screen.findByLabelText(t("pairing.codeLabel"))
  await waitFor(() => expect(code.matches(":disabled")).toBe(false))
  expect(unlock).not.toHaveBeenCalled()
  return { code, button, unlock, onDone, onBack }
}

it("resumes the selected account's unlock as soon as the pairing code is accepted", async () => {
  const { code, unlock, onDone } = await openPairing()
  fireEvent.change(code, { target: { value: "123456" } })
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce())
  expect(unlock).toHaveBeenCalledExactlyOnceWith({
    accountId: "bob",
    vaultId: "apple",
    loginId: "bob",
  })
  expect(screen.queryByLabelText(t("pairing.codeLabel"))).toBeNull()
})

it("returns to the unlock button without leaving or unlocking when pairing is cancelled", async () => {
  const { button, unlock, onBack, onDone } = await openPairing()
  fireEvent.click(screen.getByRole("button", { name: t("popup.back") }))
  await waitFor(() => expect(document.activeElement).toBe(button))
  expect(unlock).not.toHaveBeenCalled()
  expect(onBack).not.toHaveBeenCalled()
  expect(onDone).not.toHaveBeenCalled()
})
