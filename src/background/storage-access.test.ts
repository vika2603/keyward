import { afterEach, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { CONTENT_MESSAGE, onVaultsChanged, VAULTS_CHANGED_KEY } from "./api"
import { protectLocalStorage } from "./storage-access"

afterEach(() => {
  vi.restoreAllMocks()
  fakeBrowser.reset()
})

it("refreshes once per matching local write and stops on unsubscribe", async () => {
  const refresh = vi.fn()
  const stop = onVaultsChanged(refresh, "loginTools")
  const { local, session } = fakeBrowser.storage
  await session.set({ [VAULTS_CHANGED_KEY]: 1 })
  await local.set({ settings: {} })
  expect(refresh).not.toHaveBeenCalled()
  await local.set({ loginTools: {}, [VAULTS_CHANGED_KEY]: 1 })
  expect(refresh).toHaveBeenCalledOnce()
  stop()
  await local.set({ [VAULTS_CHANGED_KEY]: 2 })
  expect(refresh).toHaveBeenCalledOnce()
})

it("restricts local data and sends frames only a configuration notice", async () => {
  const restrict = vi.fn(async () => {})
  Object.defineProperty(fakeBrowser.storage.local, "setAccessLevel", {
    configurable: true,
    value: restrict,
  })
  const send = vi
    .spyOn(fakeBrowser.tabs, "sendMessage")
    .mockImplementation(() => Promise.resolve())
  const tab = await fakeBrowser.tabs.create({ url: "https://example.com/" })
  const query = vi
    .spyOn(fakeBrowser.tabs, "query")
    .mockImplementation(() => Promise.resolve([tab]))
  protectLocalStorage()
  expect(restrict).toHaveBeenCalledWith({ accessLevel: "TRUSTED_CONTEXTS" })
  await fakeBrowser.storage.local.set({
    "generator.history": [{ value: "private" }],
    // An unlock writes it while the popup waits for its lists, so frames hear of it later.
    [VAULTS_CHANGED_KEY]: 1,
  })
  expect(query).not.toHaveBeenCalled()
  await fakeBrowser.storage.local.set({ settings: { language: "en" } })
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  expect(send).toHaveBeenCalledWith(tab.id, {
    [CONTENT_MESSAGE]: 1,
    type: "config.changed",
  })
})
