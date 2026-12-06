// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import type { VaultView } from "@/background/api"
import { t } from "@/lib/i18n"
import { App } from "./App"
import { newListPlace } from "./main/list-place"
import { loadViewCache, saveNavigationState } from "./view-cache"

const background = vi.hoisted(() => ({
  answer: (_type: string, _payload: unknown): unknown => null,
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string, payload: unknown) =>
    background.answer(type, payload) ??
    (type === "popup.takeView" ? { name: "main" } : null),
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it("reopens the site's Passwords results after an edit in the native app changes the login ID", async () => {
  fakeBrowser.reset()
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600)
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No favicons"))
  const login = {
    id: "old-id",
    username: "alice",
    title: "Example portal",
    host: "example.com",
  }
  const passwordVault: VaultView = {
    id: "apple",
    kind: "apple",
    label: "Passwords",
    status: "ready",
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
  fireEvent.click(
    await screen.findByRole("button", { name: t("popup.detail.edit") }),
  )
  fireEvent.change(screen.getByLabelText(t("popup.add.username")), {
    target: { value: "bob" },
  })
  fireEvent.click(
    screen.getByRole("button", { name: t("popup.detail.editInPasswordsApp") }),
  )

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
