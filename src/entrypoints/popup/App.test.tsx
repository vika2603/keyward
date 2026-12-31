// @vitest-environment happy-dom

import { act, fireEvent, screen, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { VAULTS_CHANGED_KEY, type VaultView } from "@/background/api"
import {
  changeValue,
  findButton,
  findMenuItem,
  getButton,
  mockBackground,
  queryButton,
  render,
} from "@/components/keyward/test-support"
import { isRecord } from "@/lib/guards"
import { t } from "@/lib/i18n"
import { announceVaultLock } from "@/lib/popup-session"
import {
  bitwardenAccount,
  passwordsAccount,
} from "@/lib/providers/test-support"
import { App } from "./App"
import { newListPlace } from "./main/list-place"
import { loadViewCache, saveNavigationState } from "./view-cache"

const background = {
  answer: (_type: string, _payload: unknown): unknown => null,
}

mockBackground(
  async (type: string, payload: unknown) =>
    background.answer(type, payload) ??
    (type === "popup.takeView" ? { name: "main" } : null),
)

beforeEach(() => {
  fakeBrowser.reset()
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600)
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No favicons"))
})

describe("coming back to the list from an item", () => {
  const BITWARDEN: VaultView = {
    ...bitwardenAccount("bitwarden:me", "Personal"),
    logins: [
      { id: "one", username: "alice", title: "Portal", host: "example.com" },
      { id: "two", username: "bob", title: "Router", host: "example.com" },
    ],
  }
  const LOCKED: VaultView = { ...BITWARDEN, status: "locked", logins: [] }

  /** Opens alice's login from the list. */
  async function openLogin() {
    const vault = { current: BITWARDEN, unread: false }
    background.answer = (type, payload) => {
      switch (type) {
        case "popup.state":
          if (vault.unread && (!isRecord(payload) || !payload.statusOnly))
            return new Promise(() => {})
          return {
            page: { url: "https://example.com", host: "example.com" },
            vaults: [vault.current],
          }
        case "popup.allItems":
          return vault.unread ? new Promise(() => {}) : [vault.current]
        case "popup.details":
          return {
            name: "Portal",
            username: "alice",
            uris: [],
            hasCode: false,
            secretsWithheld: false,
            editable: true,
          }
        case "popup.editable":
          return {
            name: "Portal",
            username: "alice",
            password: "correct horse",
            uris: [],
            notes: "",
            totp: "",
            customFields: [],
          }
        case "popup.folders":
          return []
        default:
          return null
      }
    }
    render(<App />)
    await screen.findByText("bob")
    return {
      open: async () => {
        fireEvent.click(screen.getByText("alice"))
        await findButton(t("popup.back"))
        expect(screen.queryByText("bob")).toBeNull()
      },
      /** From here on the vault reads as `next`, and its items take their time. */
      become: (next: VaultView) => {
        vault.current = next
        vault.unread = true
      },
    }
  }
  const signal = () =>
    act(() => browser.storage.local.set({ [VAULTS_CHANGED_KEY]: Date.now() }))
  const goBack = () => fireEvent.click(getButton(t("popup.back")))

  it("keeps the popup open until Chrome opens settings", async () => {
    const opened = Promise.withResolvers<void>()
    const open = vi
      .spyOn(browser.runtime, "openOptionsPage")
      .mockImplementation(() => opened.promise)
    const close = vi.spyOn(window, "close").mockImplementation(() => {})
    await openLogin()
    fireEvent.click(getButton(t("popup.settings")))
    expect(open).toHaveBeenCalledOnce()
    expect(close).not.toHaveBeenCalled()
    await act(async () => opened.resolve())
    expect(close).toHaveBeenCalledOnce()
  })

  it("shows the list at once, also after a sync that left the vaults open", async () => {
    const popup = await openLogin()
    await signal()
    await popup.open()
    popup.become(BITWARDEN)
    goBack()
    expect(screen.getByText("bob")).toBeTruthy()
  })

  it("does not show the names of a vault that locked meanwhile", async () => {
    const popup = await openLogin()
    await popup.open()
    popup.become(LOCKED)
    await signal()
    await vi.waitFor(() => expect(queryButton(t("popup.back"))).toBeNull())
    expect(screen.queryByText("bob")).toBeNull()
  })

  it("does not show a deleted login again", async () => {
    const popup = await openLogin()
    await popup.open()
    fireEvent.click(await findButton("More actions"))
    fireEvent.click(await findMenuItem("Move to trash"))
    const dialog = await screen.findByRole("alertdialog")
    popup.become(BITWARDEN)
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Move to trash" }),
    )
    await screen.findByText("Moved Portal to the trash.")
    const search = await screen.findByRole("searchbox")
    expect(screen.queryByText("alice")).toBeNull()
    // A search can be typed while the list loads.
    expect(document.activeElement).toBe(search)
  })

  it("does not show the names of a vault whose lock closed the security checkup", async () => {
    const popup = await openLogin()
    fireEvent.click(getButton(t("popup.security.title")))
    await findButton(t("popup.back"))
    popup.become(LOCKED)
    // The checkup leaves at the lock, which is told before the change of the vaults.
    await act(() => announceVaultLock(BITWARDEN.id))
    expect(await screen.findByRole("searchbox")).toBeTruthy()
    expect(screen.queryByText("bob")).toBeNull()
  })

  it("does not show the old name of an edited login", async () => {
    const popup = await openLogin()
    await popup.open()
    fireEvent.click(await findButton(t("popup.detail.edit")))
    changeValue(await screen.findByDisplayValue("alice"), "alice.new")
    popup.become(BITWARDEN)
    fireEvent.click(getButton("Save"))
    await screen.findByText(t("popup.detail.loginUpdated"))
    goBack()
    expect(await screen.findByRole("searchbox")).toBeTruthy()
    expect(screen.queryByText("alice")).toBeNull()
  })
})

it("reopens the site's Passwords results after an edit in the native app changes the login ID", async () => {
  const login = {
    id: "old-id",
    username: "alice",
    title: "Example portal",
    host: "example.com",
  }
  const passwordVault: VaultView = {
    ...passwordsAccount(),
    logins: [],
  }
  await saveNavigationState(
    { name: "detail", login, vault: passwordVault },
    "old search",
    newListPlace(),
  )
  let renamed = false
  const handedOff = vi.fn(async () => {
    // The system steals focus from the toolbar popup and Chrome closes it.
    window.dispatchEvent(new Event("pagehide"))
    return loadViewCache()
  })
  const request = vi.fn((type: string, payload: unknown) => {
    if (type === "popup.state") return { page: null, vaults: [passwordVault] }
    if (type === "popup.allItems") return []
    if (type === "popup.details") {
      return {
        name: login.title,
        username: login.username,
        uris: [login.host],
        hasCode: false,
        secretsWithheld: false,
        editable: false,
        canUpdatePassword: true,
      }
    }
    if (type === "apple.openPasswordsApp") return handedOff()
    if (type === "popup.search") {
      if (!renamed) return [passwordVault]
      expect(payload).toEqual({ query: login.host })
      return [
        {
          ...passwordVault,
          logins: [{ ...login, id: "new-id", username: "bob" }],
        },
      ]
    }
    return null
  })
  background.answer = request
  const popup = render(<App />)
  fireEvent.click(await findButton(t("popup.detail.edit")))
  changeValue(screen.getByLabelText(t("popup.add.username")), "bob")
  fireEvent.click(getButton(t("popup.detail.editInPasswordsApp")))

  await vi.waitFor(() => expect(handedOff).toHaveBeenCalledOnce())
  const saved = await handedOff.mock.results[0]?.value
  expect(saved).toMatchObject({
    view: { name: "main" },
    query: login.host,
    place: { tab: "apple" },
  })
  expect(request).toHaveBeenCalledWith("apple.openPasswordsApp", {
    site: login.host,
  })
  expect(request).not.toHaveBeenCalledWith(
    "popup.updatePassword",
    expect.anything(),
  )

  popup.unmount()
  renamed = true
  render(<App />)
  expect(await screen.findByText("bob")).toBeTruthy()
  expect(screen.queryByText("alice")).toBeNull()
})
