import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Sender } from "@/lib/messaging"
import {
  offerCandidate,
  pendingSetup,
  resetContextMenus,
  watchCodeSetup,
} from "./code-setup"
import { contentHandlers } from "./handlers/content"
import {
  fakeContextMenus,
  fakeProviders,
  resetBackground,
  setFrame,
} from "./test-support"

vi.mock("./page", async () => (await import("./test-support")).pageModule)

const TAB = 5
const KEY =
  "otpauth://totp/Example:someone?secret=ABCDEFGHIJKLMNOP&issuer=Example"

let contextMenus: ReturnType<typeof fakeContextMenus>
const openPopup = vi.fn()

beforeEach(() => {
  resetBackground()
  contextMenus = fakeContextMenus()
  setFrame(TAB, 0, "https://bank.example.com/settings")
  setFrame(TAB, 3, "https://widget.example.net/setup")
  watchCodeSetup(openPopup)
})

/** Tells the background, as a content script does, that it runs in a frame's new page. */
const pageReady = (tabId: number, frameId = 0) =>
  contentHandlers(fakeProviders([]).providers)["content.ready"].handle(null, {
    kind: "contentScript",
    tab: { id: tabId },
    frameId,
  } as Sender)

const itemShows = () =>
  contextMenus.created.findLast(({ id }) => id === "setUpCode")?.visible

describe("watchCodeSetup", () => {
  it("sets a key up for the site of the frame it was picked in, not the top page's", async () => {
    expect(await offerCandidate(TAB, 3, { uri: KEY })).toBe(true)
    await contextMenus.click(
      { menuItemId: "setUpCode", frameId: 3 },
      { id: TAB, url: "https://bank.example.com/settings" },
    )
    const pending = await pendingSetup()
    expect(pending.page.hostname).toBe("widget.example.net")
    expect(pending.uri).toBe(KEY)
    expect(openPopup).toHaveBeenCalledWith({ name: "codeSetup" })
  })

  it("restores the QR action when the login menu is rebuilt", async () => {
    await offerCandidate(TAB, 0, { uri: KEY })
    await resetContextMenus()
    expect(itemShows()).toBe(true)
    await offerCandidate(TAB, 0, {})
    expect(itemShows()).toBe(false)
  })

  it("shows the item only while the pointer is on a key", async () => {
    await offerCandidate(TAB, 0, { uri: KEY })
    expect(itemShows()).toBe(true)
    await offerCandidate(TAB, 0, {})
    expect(itemShows()).toBe(false)
  })

  it("shows the item for a key whose discovery started the worker", async () => {
    await vi.waitFor(() => expect(contextMenus.created).toHaveLength(1))
    watchCodeSetup(openPopup)
    await offerCandidate(TAB, 0, { uri: KEY })
    await vi.waitFor(() => expect(contextMenus.created).toHaveLength(2))
    expect(itemShows()).toBe(true)
  })

  it("still offers the key under the pointer after the worker restarted", async () => {
    await offerCandidate(TAB, 0, { uri: KEY })
    vi.resetModules()
    const restarted = await import("./code-setup")
    restarted.watchCodeSetup(openPopup)
    await vi.waitFor(() => expect(contextMenus.created).toHaveLength(2))
    expect(itemShows()).toBe(true)
    await contextMenus.click(
      { menuItemId: "setUpCode", frameId: 0 },
      { id: TAB },
    )
    expect((await restarted.pendingSetup()).uri).toBe(KEY)
    expect(openPopup).toHaveBeenCalledWith({ name: "codeSetup" })
  })

  it("withdraws the key of a page once the tab loads another, also after the worker restarted", async () => {
    await offerCandidate(TAB, 0, { uri: KEY })
    setFrame(TAB, 0, "https://other-site.example.net/")
    await pageReady(TAB)
    await vi.waitFor(() => expect(itemShows()).toBe(false))
    vi.resetModules()
    const restarted = await import("./code-setup")
    restarted.watchCodeSetup(openPopup)
    await vi.waitFor(() => expect(contextMenus.created).toHaveLength(2))
    expect(itemShows()).toBe(false)
    await contextMenus.click(
      { menuItemId: "setUpCode", frameId: 0 },
      { id: TAB, url: "https://other-site.example.net/" },
    )
    await expect(pendingSetup()).rejects.toMatchObject({ code: "noSetup" })
  })

  it("keeps the key under the pointer while another tab or a frame loads a page", async () => {
    await offerCandidate(TAB, 0, { uri: KEY })
    await pageReady(TAB + 1)
    await pageReady(TAB, 3)
    await contextMenus.click(
      { menuItemId: "setUpCode", frameId: 0 },
      { id: TAB, url: "https://bank.example.com/settings" },
    )
    expect((await pendingSetup()).uri).toBe(KEY)
    expect(itemShows()).toBe(true)
  })

  it("ignores a click in another frame than the one that offered the key", async () => {
    await offerCandidate(TAB, 3, { uri: KEY })
    await contextMenus.click(
      { menuItemId: "setUpCode", frameId: 0 },
      { id: TAB, url: "https://bank.example.com/settings" },
    )
    await expect(pendingSetup()).rejects.toMatchObject({ code: "noSetup" })
    expect(openPopup).not.toHaveBeenCalled()
  })

  it("offers nothing for a link that is not an authenticator key", async () => {
    expect(
      await offerCandidate(TAB, 0, { uri: "otpauth://hotp/Example?secret=x" }),
    ).toBe(false)
    await contextMenus.click(
      { menuItemId: "setUpCode", frameId: 0 },
      { id: TAB },
    )
    await expect(pendingSetup()).rejects.toMatchObject({ code: "noSetup" })
  })
})
