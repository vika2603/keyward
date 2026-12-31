import http from "node:http"
import { describe, expect } from "vitest"
import { suiteTest as it } from "./fixtures"
import type { ExtensionHarness } from "./harness"
import { saveShot } from "./layout-faults"
import { listenOnLoopback } from "./local-server"
import {
  buttonNamed,
  byRole,
  exactText,
  expectCount,
  expectInput,
  named,
} from "./locators"
import { loginCipher, type MockBitwardenServer } from "./mock-bitwarden"

declare const chrome: typeof browser

describe("E2E 05 — Generator, Strength Meter, History, Forwarded Aliases & Security Checkup", () => {
  let extension: ExtensionHarness
  let bitwarden: MockBitwardenServer

  it.beforeAll(({ browser, server }) => {
    extension = browser
    bitwarden = server
  })

  /** The generator history as stored, for checking which values entered it. */
  const historyText = () =>
    extension.serviceWorker.evaluate(async () => {
      const { storage } = chrome
      return JSON.stringify(await storage.local.get("generator.history"))
    })

  it("generates passwords, passphrases, and usernames, tracks generator history, and exposes all 6 forwarding services", async () => {
    bitwarden.reset({ ciphers: [] })
    await extension.seedBitwarden({ server: bitwarden })
    let popup = await extension.openExtensionPage("popup.html")

    // Open Generator view.
    await byRole(popup, "button", "Generator").click()
    await popup
      .getByTestId("password-strength-meter")
      .waitFor({ timeout: 5000 })

    // The value shown on opening stays in the history when another replaces it at once.
    const generatedValue = popup.getByTestId("generated-value")
    const opened = (await generatedValue.textContent()) ?? ""
    expect(opened).not.toBe("")
    await byRole(popup, "button", "Regenerate").click()
    await expect.poll(() => generatedValue.textContent()).not.toBe(opened)
    await expect.poll(historyText).toContain(opened)

    // Copy password -> records entry into Generator History.
    await buttonNamed(popup, "Copy").click()

    const symbols = byRole(popup, "checkbox", "Symbols")
    const symbolSet = popup.getByLabel("Symbol set")
    const originalSet = await symbolSet.inputValue()
    await symbols.click()
    expect(await symbolSet.count()).toBe(0)
    expect(await popup.getByLabel("Minimum symbols").count()).toBe(0)
    expect(await generatedValue.textContent()).toMatch(/^[a-zA-Z0-9]+$/)
    await symbols.click()
    expect(await symbolSet.inputValue()).toBe(originalSet)

    // Switch to Passphrase tab.
    await byRole(popup, "tab", "Passphrase").click()
    await popup
      .getByTestId("password-strength-meter")
      .waitFor({ timeout: 5000 })

    const wordCount = byRole(popup, "spinbutton", "Words")
    const slider = byRole(popup, "slider", "Words")
    const before = Number(await wordCount.inputValue())
    await slider.press("ArrowRight")
    await expectInput(wordCount, String(before + 1))
    await wordCount.fill("4")
    await expect.poll(() => slider.getAttribute("aria-valuenow")).toBe("4")

    // The generator links to Settings without loading API keys into the popup.
    await byRole(popup, "tab", "Username").click()
    await byRole(popup, "combobox", "Type").click()
    await byRole(popup, "option", "Forwarded email alias").click()
    expect(await popup.getByLabel("API key").count()).toBe(0)
    const openedSettings = extension.context.waitForEvent("page")
    await byRole(popup, "button", "Set up email aliases").click()
    const settings = await openedSettings
    await settings.waitForURL("**/options.html#email")
    for (const service of [
      "SimpleLogin",
      "Addy.io",
      "Fastmail Masked Email",
      "Firefox Relay",
      "DuckDuckGo Email Protection",
      "ForwardEmail",
    ]) {
      await byRole(settings, "button", service).waitFor({ timeout: 5000 })
    }
    await byRole(settings, "button", "DuckDuckGo Email Protection").click()
    await settings.locator("#duckduckgo-key").fill("local-test-key")
    await named(settings, "switch", /Offer DuckDuckGo/).waitFor()
    await settings.reload({ waitUntil: "networkidle" })
    await buttonNamed(settings, /DuckDuckGo/).click()
    expect(
      await byRole(
        settings,
        "combobox",
        "Preferred for sign-ups",
      ).textContent(),
    ).toContain("DuckDuckGo")
    expect(await settings.locator("#duckduckgo-key").inputValue()).toBe(
      "local-test-key",
    )
    expect(
      await settings.getByText("This action is not allowed.").count(),
    ).toBe(0)
    await settings.setViewportSize({ width: 390, height: 700 })
    await byRole(settings, "combobox", "Preferred for sign-ups").click()
    const configured = named(settings, "option", /DuckDuckGo/)
    await configured.waitFor()
    expect(
      await configured.evaluate((row) => row.scrollWidth <= row.clientWidth),
    ).toBe(true)
    await settings.keyboard.press("Escape")
    await settings.close()
    // Opening Settings closes the toolbar popup. It reopens on the generator.
    popup = await extension.openExtensionPage("popup.html")
    await popup
      .getByText("DuckDuckGo Email Protection")
      .waitFor({ timeout: 5000 })

    // Open Generator History -> verify copied entry is listed and a confirmed clear empties it.
    await byRole(popup, "button", "Generator history").click()
    await byRole(popup, "heading", "Generator history").waitFor({
      timeout: 5000,
    })
    await byRole(popup, "button", "Show passwords").click()
    await exactText(popup, opened).first().waitFor()
    await byRole(popup, "button", "Hide passwords").click()
    await exactText(popup, opened).first().waitFor({ state: "hidden" })
    await byRole(popup, "button", "Clear history").click()
    await byRole(
      byRole(popup, "alertdialog", "Clear the generator history?"),
      "button",
      "Clear all",
    ).press("Enter")
    await popup.getByText("No history").waitFor({ timeout: 5000 })
    expect(await byRole(popup, "button", "Show passwords").isDisabled()).toBe(
      true,
    )
    await popup.close()
  })

  it("only persists standalone password changes on explicit save and can recover the original defaults", async () => {
    bitwarden.reset({ ciphers: [] })
    await extension.seedBitwarden({ server: bitwarden })
    const popup = await extension.openExtensionPage("popup.html", {
      timeout: 5000,
    })
    await popup.setViewportSize({ width: 380, height: 600 })
    const button = (name: string) => buttonNamed(popup, name)
    const item = (name: string) => named(popup, "menuitem", name)
    const length = byRole(popup, "spinbutton", "Length")
    const checkLength = async (expected: number) => {
      await expectInput(length, String(expected))
      await expect
        .poll(
          async () =>
            (await popup.getByTestId("generated-value").textContent())?.length,
        )
        .toBe(expected)
    }
    const reopen = async () => {
      await button("Back").click()
      await button("Generator").click()
    }
    await button("Generator").click()
    await checkLength(20)
    const symbols = popup.getByLabel("Symbol set", { exact: true })
    const previousSymbols = await symbols.inputValue()
    const actionTop = () =>
      button("Regenerate").evaluate((el) => el.getBoundingClientRect().top)
    const beforeEdit = await actionTop()
    await symbols.fill(" ")
    expect(await button("Copy").isDisabled()).toBe(true)
    expect(await button("Regenerate").isDisabled()).toBe(true)
    expect(await actionTop()).toBe(beforeEdit)
    await saveShot(popup, "empty-symbols")
    await symbols.fill(previousSymbols)
    await checkLength(20)
    await length.fill("128")
    await checkLength(128)
    await button("Generator history").click()
    await button("Back").click()
    await checkLength(128)
    await reopen()
    await checkLength(20)

    await length.fill("128")
    await button("Save rules").click()
    expect(await item("Save for this site").count()).toBe(0)
    await item("Set as global default").click()
    await button("Global defaults").waitFor()
    await reopen()
    await checkLength(128)
    await button("Global defaults").click()
    await item("Preview original settings (20 characters)").click()
    await checkLength(20)
    await button("Save rules").click()
    await item("Discard changes").click()
    await checkLength(128)
    await button("Global defaults").click()
    await item("Preview original settings (20 characters)").click()
    await button("Save rules").click()
    await item("Set as global default").click()
    await button("Save rules").waitFor({ state: "hidden" })
    await reopen()
    await checkLength(20)
    await popup.close()
  })

  it("uses the same device-local forwarding key with Bitwarden unlocked, locked or absent", async () => {
    const API_KEY = "sl-e2e-api-key"
    const keysReceived: string[] = []
    const simpleLogin = http.createServer((request, response) => {
      keysReceived.push(String(request.headers.authentication))
      response.setHeader("content-type", "application/json")
      response.end(JSON.stringify({ email: "alias-1@sl.test" }))
    })
    const port = await listenOnLoopback(simpleLogin)
    const serverUrl = `http://127.0.0.1:${port}`
    const storedText = (area: "local" | "session") =>
      extension.serviceWorker.evaluate(async (name) => {
        const { storage } = chrome
        return JSON.stringify(await storage[name].get(null))
      }, area)
    try {
      await extension.clearStorage()
      bitwarden.reset({ ciphers: [] })
      await extension.seedBitwarden({ server: bitwarden, name: "Personal BW" })
      const settings = await extension.openExtensionPage("options.html#email", {
        timeout: 5000,
      })
      await byRole(settings, "button", "SimpleLogin").click()
      await settings.locator("#simplelogin-url").fill(serverUrl)
      await settings.locator("#simplelogin-key").fill(API_KEY)
      await expect.poll(() => storedText("local")).toContain(API_KEY)
      expect(await storedText("local")).not.toContain("bitwarden.secrets.")
      expect(await storedText("session")).not.toContain(API_KEY)
      await extension.lockFromElsewhere()
      await settings.reload({ waitUntil: "networkidle" })
      await byRole(settings, "button", "SimpleLogin").click()
      expect(await settings.locator("#simplelogin-key").inputValue()).toBe(
        API_KEY,
      )
      expect(keysReceived).toEqual([])
      const popup = await extension.openExtensionPage("popup.html?window=1", {
        timeout: 5000,
      })
      await byRole(popup, "button", "Generator").click()
      await byRole(popup, "tab", "Username").click()
      const generate = byRole(popup, "button", "Generate alias")
      await generate.waitFor()
      await settings.bringToFront()
      await settings.locator("#simplelogin-key").fill("")
      await expect.poll(() => storedText("local")).not.toContain(API_KEY)
      await popup.bringToFront()
      await generate.waitFor({ state: "hidden" })
      await settings.bringToFront()
      await settings.locator("#simplelogin-key").fill(API_KEY)
      await expect.poll(() => storedText("local")).toContain(API_KEY)
      await popup.bringToFront()
      await generate.click()
      await popup.getByText("alias-1@sl.test").waitFor()
      expect(keysReceived).toEqual([API_KEY])
      expect(await popup.getByLabel("API key").count()).toBe(0)
      await settings.bringToFront()
      await settings.locator("#simplelogin-key").fill("")
      await expect
        .poll(() => byRole(popup, "button", "Regenerate").isDisabled())
        .toBe(true)
      expect(await buttonNamed(popup, "Copy").isEnabled()).toBe(true)
      await settings.locator("#simplelogin-key").fill(API_KEY)
      await buttonNamed(settings, /DuckDuckGo/).click()
      await settings.locator("#duckduckgo-key").fill("duck-test-only")
      await named(settings, "switch", /Offer DuckDuckGo/).waitFor()
      await popup.bringToFront()
      const service = byRole(popup, "combobox", "Service")
      await service.click()
      await named(popup, "option", /DuckDuckGo/).click()
      await expect.poll(() => service.textContent()).toContain("DuckDuckGo")
      await expect
        .poll(() =>
          byRole(settings, "combobox", "Preferred for sign-ups").textContent(),
        )
        .toContain("SimpleLogin")
      expect(await popup.getByText("alias-1@sl.test").count()).toBe(0)
      expect(keysReceived).toEqual([API_KEY])
      await popup.close()
      await settings.close()
      await extension.clearStorage()
      const standalone = await extension.openExtensionPage("options.html#email")
      await byRole(standalone, "button", "SimpleLogin").click()
      await standalone.locator("#simplelogin-key").fill(API_KEY)
      await expect.poll(() => storedText("local")).toContain(API_KEY)
      expect(await storedText("session")).not.toContain(API_KEY)
      await standalone.close()
    } finally {
      await new Promise((resolve) => simpleLogin.close(resolve))
    }
  })

  it("runs local Security Checkup identifying weak, reused, and HTTP items while skipping reprompt items", async () => {
    const sharedPw = "Shared#Str0ng!Pass99"
    bitwarden.reset({
      ciphers: [
        loginCipher(bitwarden, {
          id: "sec-weak-http",
          name: "Legacy Router",
          username: "admin",
          password: "password123",
          uri: "http://router.example.com/login",
        }),
        loginCipher(bitwarden, {
          id: "sec-reuse-1",
          name: "Reused App One",
          username: "alice",
          password: sharedPw,
          uri: "https://one.example.com",
        }),
        loginCipher(bitwarden, {
          id: "sec-reuse-2",
          name: "Reused App Two",
          username: "alice",
          password: sharedPw,
          uri: "https://two.example.com",
        }),
        loginCipher(bitwarden, {
          id: "sec-reprompt",
          name: "Reprompt Protected",
          username: "root",
          password: "123456",
          uri: "http://protected.example.com",
          reprompt: 1,
        }),
      ],
    })
    await extension.seedBitwarden({ server: bitwarden })

    const popup = await extension.openExtensionPage("popup.html")
    await byRole(popup, "button", "Security checkup").click()
    await popup.getByText("Legacy Router").first().waitFor({ timeout: 10_000 })
    await popup.getByText("Reused App One").first().waitFor({ timeout: 5000 })
    await popup.getByText("Used 2 times").first().waitFor({ timeout: 5000 })
    // Reprompt-protected items stay excluded from automated audit.
    expect(await popup.getByText("Reprompt Protected").count()).toBe(0)

    expect(await popup.getByText("Legacy Router").count()).toBe(1)
    const reused = buttonNamed(popup, /^Reused 2$/)
    await reused.click()
    expect(await popup.getByText("Legacy Router").isVisible()).toBe(false)
    await popup.getByText("Reused App One").click()
    await byRole(popup, "heading", "Login details").waitFor()
    await popup.keyboard.press("Escape")
    await reused.waitFor()
    expect(await reused.getAttribute("aria-pressed")).toBe("true")
    await expect
      .poll(() => popup.locator(":focus").textContent())
      .toContain("Reused App One")
    await buttonNamed(popup, "All").click()
    await popup.getByText("Legacy Router").first().click()
    await byRole(popup, "heading", "Login details").waitFor()
    await popup.keyboard.press("Escape")
    await expect
      .poll(() => popup.locator("h1").textContent())
      .toBe("Security checkup")
    await popup.getByText("Legacy Router").first().waitFor()
    await extension.lockFromElsewhere()
    await expectCount(popup.getByText("Legacy Router"), 0)
    await exactText(popup, "Unlock Bitwarden").waitFor({ timeout: 5000 })
    await popup.close()
  })
})
