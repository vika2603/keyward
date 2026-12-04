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

/** The active tab, navigated to `url`, as the browser describes it to its listeners. */
async function activeTabAt(url: string): Promise<Browser.tabs.Tab> {
  const created = await fakeBrowser.tabs.create({ url })
  const tab = { ...created, id: TAB, url, active: true }
  pageModule.activeTab.mockResolvedValue(tab)
  return tab
}

/** Tells the listeners that a frame of the tab, 0 for its top frame, committed a new document. */
async function committed(tab: Browser.tabs.Tab, frameId: number) {
  await fakeBrowser.webNavigation.onCommitted.trigger({
    tabId: TAB,
    frameId,
    parentFrameId: frameId === 0 ? -1 : 0,
    url: tab.url ?? "",
    documentId: `document-${frameId}`,
    documentLifecycle: "active",
    frameType: frameId === 0 ? "outermost_frame" : "sub_frame",
    processId: 1,
    timeStamp: Date.now(),
    transitionType: frameId === 0 ? "reload" : "auto_subframe",
    transitionQualifiers: [],
  })
}

/** The events of a page that the tab loads again at the same URL, with `frameId` committing. */
async function loadAgain(tab: Browser.tabs.Tab, frameId: number) {
  await fakeBrowser.tabs.onUpdated.trigger(TAB, { status: "loading" }, tab)
  await committed(tab, frameId)
  await vi.runAllTimersAsync()
  await fakeBrowser.tabs.onUpdated.trigger(TAB, { status: "complete" }, tab)
  await vi.runAllTimersAsync()
}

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

it("reads the page's logins once for a navigation that finishes loading late, and draws the badge after each event", async () => {
  const login = { id: "item-1", username: "someone", title: "Example" }
  const { providers } = fakeProviders([{ info: accountVault, logins: [login] }])
  const loginsForPage = vi.spyOn(providers, "loginsForPage")
  const onLogins = vi.fn()
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  watchToolbar(providers, onLogins)
  await vi.runAllTimersAsync()
  loginsForPage.mockClear()
  onLogins.mockClear()
  setBadgeText.mockClear()

  const tab = await activeTabAt("https://accounts.example.com/next")
  await fakeBrowser.tabs.onUpdated.trigger(
    TAB,
    { status: "loading", url: tab.url },
    tab,
  )
  await committed(tab, 0)
  await vi.runAllTimersAsync()
  await fakeBrowser.tabs.onUpdated.trigger(TAB, { status: "complete" }, tab)
  await vi.runAllTimersAsync()
  expect(loginsForPage).toHaveBeenCalledOnce()
  expect(onLogins).toHaveBeenCalledOnce()
  expect(setBadgeText).toHaveBeenCalledTimes(2)
  expect(setBadgeText).toHaveBeenLastCalledWith({ tabId: TAB, text: "1" })
})

it("reads the logins again when asked to, as after an unlock, or for another page", async () => {
  const { providers } = fakeProviders([{ info: accountVault, logins: [] }])
  const loginsForPage = vi.spyOn(providers, "loginsForPage")
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  const refresh = watchToolbar(providers)
  await vi.runAllTimersAsync()
  expect(loginsForPage).toHaveBeenCalledOnce()

  refresh()
  await vi.runAllTimersAsync()
  expect(loginsForPage).toHaveBeenCalledTimes(2)

  const tab = await activeTabAt("https://accounts.example.com/other")
  await fakeBrowser.tabs.onUpdated.trigger(TAB, { url: tab.url }, tab)
  await vi.runAllTimersAsync()
  expect(loginsForPage).toHaveBeenCalledTimes(3)
})

it("reads the logins again for a reload and for the focus coming back, as they may have changed in another app", async () => {
  const login = { id: "item-1", username: "someone", title: "Example" }
  const vault = { info: accountVault, logins: [login] }
  const { providers } = fakeProviders([vault])
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  watchToolbar(providers)
  await vi.runAllTimersAsync()
  const tab = await activeTabAt("https://accounts.example.com/login")
  expect(setBadgeText).toHaveBeenLastCalledWith({ tabId: TAB, text: "1" })

  vault.logins = [login, { ...login, id: "item-2" }]
  await loadAgain(tab, 0)
  expect(setBadgeText).toHaveBeenLastCalledWith({ tabId: TAB, text: "2" })

  vault.logins = [login]
  await fakeBrowser.windows.onFocusChanged.trigger(1)
  await vi.runAllTimersAsync()
  expect(setBadgeText).toHaveBeenLastCalledWith({ tabId: TAB, text: "1" })
})

it("reuses the logins read for the page when only a frame in it loads", async () => {
  const { providers } = fakeProviders([{ info: accountVault, logins: [] }])
  const loginsForPage = vi.spyOn(providers, "loginsForPage")
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  watchToolbar(providers)
  await vi.runAllTimersAsync()
  const tab = await activeTabAt("https://accounts.example.com/login")
  loginsForPage.mockClear()
  setBadgeText.mockClear()

  await loadAgain(tab, 3)
  expect(loginsForPage).not.toHaveBeenCalled()
  expect(setBadgeText).toHaveBeenCalledOnce()
})

it("does not refresh when the focus leaves the browser", async () => {
  const { providers } = fakeProviders([{ info: accountVault, logins: [] }])
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  watchToolbar(providers)
  await vi.runAllTimersAsync()
  setBadgeText.mockClear()

  await fakeBrowser.windows.onFocusChanged.trigger(
    fakeBrowser.windows.WINDOW_ID_NONE,
  )
  await vi.runAllTimersAsync()
  expect(setBadgeText).not.toHaveBeenCalled()
  await fakeBrowser.windows.onFocusChanged.trigger(1)
  await vi.runAllTimersAsync()
  expect(setBadgeText).toHaveBeenCalledOnce()
})
