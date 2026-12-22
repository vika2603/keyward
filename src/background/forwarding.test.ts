import { beforeEach, describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { forwardingItem, forwardingReady } from "@/lib/forwarding-settings"

beforeEach(() => fakeBrowser.reset())

describe("device-local alias settings", () => {
  it("keeps each service separate without touching a vault or session storage", async () => {
    const config = { apiKey: "fake-test-key", domain: "", baseUrl: "" }
    await forwardingItem("duckduckgo").setValue(config)
    expect(await forwardingReady("duckduckgo")).toBe(true)
    expect(await forwardingReady("simplelogin")).toBe(false)
    expect(await fakeBrowser.storage.local.get(null)).toEqual({
      "emailAlias.duckduckgo": config,
    })
    expect(await fakeBrowser.storage.session.get(null)).toEqual({})
  })
  it("checks the domain and self-hosted URL before offering an alias", async () => {
    const item = forwardingItem("addyio")
    const settings = {
      apiKey: "example",
      baseUrl: "",
      domain: "user@example.com",
    }
    await item.setValue(settings)
    expect(await forwardingReady("addyio")).toBe(false)
    for (const baseUrl of [
      "http://example.org",
      "https://a:b@example.org",
      "https://example.org?query=1",
      "invalid",
    ]) {
      await item.setValue({ ...settings, domain: "example.com", baseUrl })
      expect(await forwardingReady("addyio")).toBe(false)
    }
  })
  it("requires a domain where needed and stops offering a cleared key", async () => {
    const item = forwardingItem("addyio")
    const settings = { apiKey: "key", domain: "", baseUrl: "" }
    await item.setValue(settings)
    expect(await forwardingReady("addyio")).toBe(false)
    await item.setValue({ ...settings, domain: "example.com" })
    expect(await forwardingReady("addyio")).toBe(true)
    await item.setValue({ ...settings, domain: "example.com", apiKey: " " })
    expect(await forwardingReady("addyio")).toBe(false)
  })
})
