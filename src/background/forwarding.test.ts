import { beforeEach, describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configuredServices, forwardingItem } from "@/lib/forwarding-settings"

beforeEach(() => fakeBrowser.reset())

describe("device-local alias settings", () => {
  it("keeps each service separate without touching a vault or session storage", async () => {
    const config = { apiKey: "fake-test-key", domain: "", baseUrl: "" }
    await forwardingItem("duckduckgo").setValue(config)
    expect(await configuredServices()).toEqual(["duckduckgo"])
    expect(await configuredServices()).not.toContain("simplelogin")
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
    expect(await configuredServices()).toEqual([])
    for (const baseUrl of [
      "http://example.org",
      "https://a:b@example.org",
      "https://example.org?query=1",
      "invalid",
    ]) {
      await item.setValue({ ...settings, domain: "example.com", baseUrl })
      expect(await configuredServices()).toEqual([])
    }
  })
  it("requires a domain where needed and stops offering a cleared key", async () => {
    const item = forwardingItem("addyio")
    const settings = { apiKey: "key", domain: "", baseUrl: "" }
    await item.setValue(settings)
    expect(await configuredServices()).toEqual([])
    await item.setValue({ ...settings, domain: "example.com" })
    expect(await configuredServices()).toEqual(["addyio"])
    await item.setValue({ ...settings, domain: "example.com", apiKey: " " })
    expect(await configuredServices()).toEqual([])
  })
})
