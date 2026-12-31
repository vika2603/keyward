// @vitest-environment happy-dom

import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import {
  changeValue,
  findButton,
  getButton,
  mockBackground,
  queryButton,
  render,
  renderWithToasts,
} from "@/components/keyward/test-support"
import { t } from "@/lib/i18n"
import { RequestError } from "@/lib/messaging"
import { announceVaultLock } from "@/lib/popup-session"
import type { AccountSummary } from "@/lib/providers/bitwarden/bitwarden-provider"
import { BitwardenUnlock } from "./bitwarden-unlock"

/** How the background answers the view; each test sets it. */
const background = {
  answer: async (_type: string, _payload?: unknown): Promise<unknown> => null,
}

mockBackground(async (type, payload) => background.answer(type, payload))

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
  renderWithToasts(
    <BitwardenUnlock onUnlocked={() => {}} onSignIn={() => {}} />,
  )
  const password = await screen.findByLabelText(t("unlock.masterPassword"))
  changeValue(password, "wrong")
  const submit = getButton(t("unlock.unlock"))
  return { password, submit }
}

describe("Bitwarden unlock", () => {
  it("shows why its accounts did not load in the view itself", async () => {
    background.answer = async () => {
      throw new RequestError("Offline", "network")
    }
    renderWithToasts(
      <BitwardenUnlock onUnlocked={() => {}} onSignIn={() => {}} />,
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

describe("unlocking with the master password another vault keeps", () => {
  const PASSWORDS = { vaultId: "apple", kind: "apple", label: "Passwords" }
  const unlockWithPasswords = () =>
    queryButton(t("unlock.fromVault", { vault: "Passwords" }))

  /** Answers as Passwords does until it is paired and after, keeping the account's login or none. */
  function answerPasswords({ keeps }: { keeps: boolean }) {
    const passwords = { paired: false }
    const unlockFromVault = vi.fn(async (_payload: unknown) => null)
    background.answer = async (type, payload) => {
      if (type === "bitwarden.accounts") return [LOCKED]
      if (type === "bitwarden.pairableMasterPasswordVaults")
        return passwords.paired ? [] : [PASSWORDS]
      if (type === "bitwarden.masterPasswordLogins")
        return passwords.paired && keeps
          ? [{ ...PASSWORDS, loginId: "own" }]
          : []
      if (type === "bitwarden.unlockFromVault") return unlockFromVault(payload)
      throw new RequestError("Unsupported", "unsupported")
    }
    return { passwords, unlockFromVault }
  }

  /** Renders the view where a vault is paired at once, or the pairing is left when `paired` is false. */
  async function renderUnlock(
    passwords: { paired: boolean },
    { paired = true } = {},
  ) {
    const onUnlocked = vi.fn()
    const onPair = vi.fn(async (_vault: unknown) => {
      passwords.paired = paired
      return paired
    })
    renderWithToasts(
      <BitwardenUnlock
        onUnlocked={onUnlocked}
        onSignIn={() => {}}
        onPair={onPair}
      />,
    )
    await screen.findByLabelText(t("unlock.masterPassword"))
    return { onUnlocked, onPair }
  }

  it("pairs a vault that lists nothing yet and goes on to unlock with the login it keeps", async () => {
    const { passwords, unlockFromVault } = answerPasswords({ keeps: true })
    const { onUnlocked, onPair } = await renderUnlock(passwords)

    const button = await waitFor(() => {
      const found = unlockWithPasswords()
      if (!found) throw new Error("Passwords is not offered")
      return found
    })
    fireEvent.click(button)

    await waitFor(() => expect(onUnlocked).toHaveBeenCalledOnce())
    expect(onPair).toHaveBeenCalledWith(PASSWORDS)
    expect(unlockFromVault).toHaveBeenCalledWith({
      accountId: LOCKED.id,
      vaultId: "apple",
      loginId: "own",
    })
  })

  it.each([
    { paired: false, titles: ["Mail", "Vault"] },
    {
      paired: true,
      titles: ["#1 · vault.example.test", "#2 · vault.example.test"],
    },
  ])(
    "offers one Passwords menu and unlocks only the chosen login (paired: $paired)",
    async ({ paired, titles }) => {
      const { passwords, unlockFromVault } = answerPasswords({ keeps: true })
      passwords.paired = paired
      const answer = background.answer
      const list = vi.fn(() => [
        { ...PASSWORDS, title: titles[0], loginId: "first-service" },
        { ...PASSWORDS, title: titles[1], loginId: "chosen-service" },
      ])
      background.answer = async (type, payload) =>
        type === "bitwarden.masterPasswordLogins" && passwords.paired
          ? list()
          : answer(type, payload)
      const { onUnlocked } = await renderUnlock(passwords)
      const label = "Unlock with Passwords"
      if (!paired) fireEvent.click(await findButton(label))
      const trigger = await screen.findByRole("button", {
        name: label,
        expanded: !paired,
      })
      expect(
        screen.getAllByRole("button", { name: /Unlock with Passwords/ }),
      ).toHaveLength(1)
      if (paired) fireEvent.keyDown(trigger, { key: "ArrowDown" })
      const items = await screen.findAllByRole("menuitem")
      expect(items.map((item) => item.textContent)).toEqual(titles)
      expect(list).toHaveBeenCalledOnce()
      expect(unlockFromVault).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole("menuitem", { name: titles[1] }))
      await waitFor(() => expect(onUnlocked).toHaveBeenCalledOnce())
      expect(unlockFromVault).toHaveBeenCalledExactlyOnceWith({
        accountId: LOCKED.id,
        vaultId: "apple",
        loginId: "chosen-service",
      })
    },
  )

  it("offers pairing again when Passwords locks while the unlock view stays open", async () => {
    const { passwords, unlockFromVault } = answerPasswords({ keeps: true })
    passwords.paired = true
    const { onUnlocked, onPair } = await renderUnlock(passwords)
    await screen.findByText("Unlock with Passwords")

    passwords.paired = false
    await act(async () => announceVaultLock("apple"))
    fireEvent.click(await screen.findByText("Unlock with Passwords"))

    await waitFor(() => expect(onUnlocked).toHaveBeenCalledOnce())
    expect(onPair).toHaveBeenCalledOnce()
    expect(unlockFromVault).toHaveBeenCalledOnce()
  })

  it("says that the paired vault keeps no login for the account, and offers it no longer", async () => {
    const { passwords, unlockFromVault } = answerPasswords({ keeps: false })
    const { onUnlocked } = await renderUnlock(passwords)

    fireEvent.click(await screen.findByText("Unlock with Passwords"))

    await screen.findByText(t("unlock.notKept", { vault: "Passwords" }))
    await waitFor(() => expect(unlockWithPasswords()).toBeNull())
    expect(unlockFromVault).not.toHaveBeenCalled()
    expect(onUnlocked).not.toHaveBeenCalled()
    // The master password is what is left to unlock with.
    expect(document.activeElement).toBe(
      screen.getByLabelText(t("unlock.masterPassword")),
    )
  })

  it("leaves the unlock as it was when the user goes back from the pairing", async () => {
    const { passwords, unlockFromVault } = answerPasswords({ keeps: true })
    const { onPair } = await renderUnlock(passwords, { paired: false })

    fireEvent.click(await screen.findByText("Unlock with Passwords"))

    await waitFor(() => expect(onPair).toHaveBeenCalledOnce())
    // Long enough for an unlock that went on regardless to ask the vault and say what it found.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(
      screen.queryByText(t("unlock.notKept", { vault: "Passwords" })),
    ).toBeNull()
    expect(unlockFromVault).not.toHaveBeenCalled()
    expect(unlockWithPasswords()).not.toBeNull()
  })

  it("offers no vault to pair where the view cannot pair one", async () => {
    answerPasswords({ keeps: true })
    renderWithToasts(
      <BitwardenUnlock onUnlocked={() => {}} onSignIn={() => {}} />,
    )
    await screen.findByLabelText(t("unlock.masterPassword"))
    // The queries have answered by the time the next one has.
    await background.answer("bitwarden.accounts")
    expect(unlockWithPasswords()).toBeNull()
  })
})
