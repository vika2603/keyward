import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { updateSettings } from "@/lib/settings"
import {
  accountVault,
  fakeProviders,
  pageModule,
  resetBackground,
} from "./test-support"
import { watchToolbar } from "./toolbar"

vi.mock("./page", async () => (await import("./test-support")).pageModule)

const TAB = 9
const setBadgeText = vi.fn(async () => {})

beforeEach(() => {
  resetBackground()
  setBadgeText.mockClear()
  // The fake browser has no action API.
  Object.assign(fakeBrowser, {
    action: {
      setBadgeText,
      setBadgeBackgroundColor: async () => {},
      setBadgeTextColor: async () => {},
      setIcon: async () => {},
    },
  })
  pageModule.activeTab.mockResolvedValue({
    id: TAB,
    url: "https://accounts.example.com/login",
  })
})

afterEach(() => {
  vi.useRealTimers()
})

it("shows the page's number of logins on the badge until the setting turns it off", async () => {
  const login = { id: "item-1", username: "someone", title: "Example" }
  const { providers } = fakeProviders([
    { info: accountVault, logins: [login, { ...login, id: "item-2" }] },
  ])
  const refresh = watchToolbar(providers)
  await vi.waitFor(() =>
    expect(setBadgeText).toHaveBeenLastCalledWith({ tabId: TAB, text: "2" }),
  )

  await updateSettings({ loginCountBadge: false })
  refresh()
  await vi.waitFor(() =>
    expect(setBadgeText).toHaveBeenLastCalledWith({ tabId: TAB, text: "" }),
  )
})

it("leaves the button as drawn when the worker starts again within the browser session", async () => {
  const login = { id: "item-1", username: "someone", title: "Example" }
  const vaults = [{ info: accountVault, logins: [login] }]
  watchToolbar(fakeProviders(vaults).providers)
  await vi.waitFor(async () => {
    expect(setBadgeText).toHaveBeenLastCalledWith({ tabId: TAB, text: "1" })
    expect(await fakeBrowser.storage.session.get(null)).not.toEqual({})
  })

  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  const restarted = fakeProviders(vaults).providers
  const loginsForPage = vi.spyOn(restarted, "loginsForPage")
  watchToolbar(restarted)
  await vi.runAllTimersAsync()
  expect(loginsForPage).not.toHaveBeenCalled()

  // A browser restart or an extension update clears storage.session and the button alike.
  await fakeBrowser.storage.session.clear()
  watchToolbar(restarted)
  await vi.runAllTimersAsync()
  expect(loginsForPage).toHaveBeenCalledOnce()
})
