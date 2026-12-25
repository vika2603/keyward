import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { getSettings, updateSettings } from "@/lib/settings"
import { retireLegacyForwarding, whenInstalled } from "./install"

const notSetUp = async () => ({
  reached: false as const,
  problem: "notSetUp" as const,
  error: "Specified native messaging host not found.",
})

/** The pages open in tabs, apart from the blank tab the fake browser starts with. */
async function openPages(): Promise<string[]> {
  return (await fakeBrowser.tabs.query({})).flatMap((tab) =>
    tab.url ? [tab.url] : [],
  )
}

describe("installing and updating", () => {
  beforeEach(() => {
    fakeBrowser.reset()
  })

  it("opens the welcome page on a new install", async () => {
    await whenInstalled("install", notSetUp)
    expect(await openPages()).toEqual([browser.runtime.getURL("/welcome.html")])
    expect((await getSettings()).appleEnabled).toBe(false)
  })

  it("turns Passwords on for a new install that already reaches its helper", async () => {
    await whenInstalled("install", async () => ({ reached: true }))
    expect((await getSettings()).appleEnabled).toBe(true)
    expect(await openPages()).toEqual([browser.runtime.getURL("/welcome.html")])
  })

  it("opens no page and leaves Passwords as it was on an update of the extension or the browser", async () => {
    const checkPasswords = vi.fn(async () => ({ reached: true as const }))
    await updateSettings({ appleEnabled: false })
    await whenInstalled("update", checkPasswords)
    await whenInstalled("chrome_update", checkPasswords)
    expect(await openPages()).toEqual([])
    expect(checkPasswords).not.toHaveBeenCalled()
    expect((await getSettings()).appleEnabled).toBe(false)
  })

  it("drops obsolete passkey sites and menu IDs on an update", async () => {
    await fakeBrowser.storage.local.set({
      passkeySites: ["example.com"],
      "loginMenus.topLevel": ["old"],
    })
    await whenInstalled("update", notSetUp)
    expect(
      await fakeBrowser.storage.local.get([
        "passkeySites",
        "loginMenus.topLevel",
      ]),
    ).toEqual({})
  })

  it("clears only legacy forwarding data across accounts and leaves new device settings intact", async () => {
    const current = { apiKey: "new-test-key", domain: "", baseUrl: "" }
    await fakeBrowser.storage.local.set({
      "bitwarden.secrets.first": { emailForwarding: "old" },
      "bitwarden.secrets.second": { emailForwarding: "old", other: "keep" },
      "bitwarden.syncState.first": { version: "keep" },
      "emailAlias.simplelogin": current,
      generatorChoices: {
        username: { forwardingAccountId: "first", type: "word" },
      },
    })
    await fakeBrowser.storage.session.set({
      "generator.forwarding": { simplelogin: { apiKey: "old-session" } },
    })
    const area: { getKeys(): Promise<string[]> } = fakeBrowser.storage.local
    const keys = vi
      .spyOn(area, "getKeys")
      .mockResolvedValueOnce(
        Object.keys(await fakeBrowser.storage.local.get(null)),
      )
    try {
      await retireLegacyForwarding()
      expect(
        await fakeBrowser.storage.local.get("bitwarden.secrets.first"),
      ).toEqual({})
    } finally {
      keys.mockRestore()
    }
    await retireLegacyForwarding()
    expect(await fakeBrowser.storage.local.get(null)).toEqual({
      legacyForwardingRemoved: true,
      "bitwarden.secrets.second": { other: "keep" },
      "bitwarden.syncState.first": { version: "keep" },
      "emailAlias.simplelogin": current,
      generatorChoices: { username: { type: "word" } },
    })
    expect(
      await fakeBrowser.storage.session.get("generator.forwarding"),
    ).toEqual({})
  })

  it("drops a forwarding API key earlier versions kept unencrypted, on an update", async () => {
    await fakeBrowser.storage.local.set({
      generatorChoices: {
        kind: "username",
        username: {
          type: "forwarded",
          forwardingService: "addyio",
          forwardingApiKey: "plain-key",
          forwardingDomain: "example.com",
          forwardingBaseUrl: "",
        },
      },
    })
    await retireLegacyForwarding()
    expect(await fakeBrowser.storage.local.get("generatorChoices")).toEqual({
      generatorChoices: {
        kind: "username",
        username: { type: "forwarded", forwardingService: "addyio" },
      },
    })
  })
})
