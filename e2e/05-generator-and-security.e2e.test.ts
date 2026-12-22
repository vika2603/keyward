import http from "node:http"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type ExtensionHarness, launchExtension } from "./harness"
import { type MockBitwardenServer, startMockBitwarden } from "./mock-bitwarden"

describe("E2E 05 — Generator, Strength Meter, History, Forwarded Aliases & Security Checkup", () => {
  let extension: ExtensionHarness
  let bitwarden: MockBitwardenServer

  beforeAll(async () => {
    bitwarden = await startMockBitwarden()
    extension = await launchExtension()
  })

  afterAll(async () => {
    await extension?.close()
    await bitwarden?.close()
  })

  /** The generator history as stored, for checking which values entered it. */
  const historyText = () =>
    extension.serviceWorker.evaluate(async () => {
      const { storage } = (
        globalThis as unknown as {
          chrome: {
            storage: {
              local: { get(key: string): Promise<Record<string, unknown>> }
            }
          }
        }
      ).chrome
      return JSON.stringify(await storage.local.get("generator.history"))
    })

  it("generates passwords, passphrases, and usernames, tracks generator history, and exposes all 6 forwarding services", async () => {
    bitwarden.reset({ ciphers: [] })
    await extension.seedBitwarden({ server: bitwarden })
    let popup = await extension.openExtensionPage("popup.html")

    // Open Generator view.
    await popup.getByRole("button", { name: "Generator" }).click()
    await popup
      .getByTestId("password-strength-meter")
      .waitFor({ state: "visible", timeout: 5000 })

    // The value shown on opening stays in the history when another replaces it at once.
    const generatedValue = popup.getByTestId("generated-value")
    const opened = (await generatedValue.textContent()) ?? ""
    expect(opened).not.toBe("")
    await popup.getByRole("button", { name: "Regenerate" }).click()
    await expect.poll(() => generatedValue.textContent()).not.toBe(opened)
    await expect.poll(historyText).toContain(opened)

    // Copy password -> records entry into Generator History.
    await popup.getByRole("button", { name: "Copy", exact: true }).click()

    const symbols = popup.getByRole("checkbox", { name: "Symbols" })
    const symbolSet = popup.getByLabel("Symbol set")
    const originalSet = await symbolSet.inputValue()
    await symbols.click()
    expect(await symbolSet.count()).toBe(0)
    expect(await popup.getByLabel("Minimum symbols").count()).toBe(0)
    expect(await generatedValue.textContent()).toMatch(/^[a-zA-Z0-9]+$/)
    await symbols.click()
    expect(await symbolSet.inputValue()).toBe(originalSet)

    // Switch to Passphrase tab.
    await popup.getByRole("tab", { name: "Passphrase" }).click()
    await popup
      .getByTestId("password-strength-meter")
      .waitFor({ state: "visible", timeout: 5000 })

    const wordCount = popup.getByRole("spinbutton", { name: "Words" })
    const slider = popup.getByRole("slider", { name: "Words" })
    const before = Number(await wordCount.inputValue())
    await slider.press("ArrowRight")
    await expect.poll(() => wordCount.inputValue()).toBe(String(before + 1))
    await wordCount.fill("4")
    await expect.poll(() => slider.getAttribute("aria-valuenow")).toBe("4")

    // The generator links to Settings without loading API keys into the popup.
    await popup.getByRole("tab", { name: "Username" }).click()
    await popup.getByRole("combobox", { name: "Type" }).click()
    await popup.getByRole("option", { name: "Forwarded email alias" }).click()
    expect(await popup.getByLabel("API key").count()).toBe(0)
    const openedSettings = extension.context.waitForEvent("page")
    await popup.getByRole("button", { name: "Set up email aliases" }).click()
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
      await settings
        .getByRole("button", { name: service })
        .waitFor({ state: "visible", timeout: 5000 })
    }
    await settings
      .getByRole("button", { name: "DuckDuckGo Email Protection" })
      .click()
    await settings.getByLabel("API key").fill("local-test-key")
    await settings.getByRole("switch", { name: /Offer DuckDuckGo/ }).waitFor()
    await settings.reload({ waitUntil: "networkidle" })
    await settings.getByRole("button", { name: /DuckDuckGo/ }).click()
    expect(
      await settings
        .getByRole("combobox", { name: "Preferred for sign-ups" })
        .textContent(),
    ).toContain("DuckDuckGo")
    expect(await settings.getByLabel("API key").inputValue()).toBe(
      "local-test-key",
    )
    expect(
      await settings.getByText("This action is not allowed.").count(),
    ).toBe(0)
    await settings.setViewportSize({ width: 390, height: 700 })
    await settings
      .getByRole("combobox", { name: "Preferred for sign-ups" })
      .click()
    const configured = settings.getByRole("option", {
      name: /DuckDuckGo/,
    })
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
    await popup.getByRole("button", { name: "Generator history" }).click()
    await popup
      .getByRole("heading", { name: "Generator history" })
      .waitFor({ state: "visible", timeout: 5000 })
    await popup.getByRole("button", { name: "Show passwords" }).click()
    await popup.getByText(opened, { exact: true }).first().waitFor()
    await popup.getByRole("button", { name: "Hide passwords" }).click()
    await popup
      .getByText(opened, { exact: true })
      .first()
      .waitFor({ state: "hidden" })
    await popup.getByRole("button", { name: "Clear history" }).click()
    await popup
      .getByRole("alertdialog", { name: "Clear the generator history?" })
      .getByRole("button", { name: "Clear all" })
      .press("Enter")
    await popup
      .getByText("No history")
      .waitFor({ state: "visible", timeout: 5000 })
    expect(
      await popup.getByRole("button", { name: "Show passwords" }).isDisabled(),
    ).toBe(true)
    await popup.close()
  })

  it("only persists standalone password changes on explicit save and can recover the original defaults", async () => {
    bitwarden.reset({ ciphers: [] })
    await extension.seedBitwarden({ server: bitwarden })
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(5000)
    await popup.setViewportSize({ width: 380, height: 600 })
    const button = (name: string) =>
      popup.getByRole("button", { name, exact: true })
    const item = (name: string) =>
      popup.getByRole("menuitem", { name, exact: true })
    const length = popup.getByRole("spinbutton", { name: "Length" })
    const checkLength = async (expected: number) => {
      await expect.poll(() => length.inputValue()).toBe(String(expected))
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
    await symbols.fill(" ")
    expect(await button("Copy").isDisabled()).toBe(true)
    expect(await button("Regenerate").isDisabled()).toBe(true)
    if (process.env.KEYWARD_UI_SHOTS_DIR)
      await popup.screenshot({
        path: `${process.env.KEYWARD_UI_SHOTS_DIR}/empty-symbols.png`,
        animations: "disabled",
      })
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
    await new Promise<void>((resolve) =>
      simpleLogin.listen(0, "127.0.0.1", resolve),
    )
    const address = simpleLogin.address()
    const serverUrl = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`
    const storedText = (area: "local" | "session") =>
      extension.serviceWorker.evaluate(async (name) => {
        const { storage } = (
          globalThis as unknown as {
            chrome: {
              storage: Record<
                "local" | "session",
                { get(keys: null): Promise<unknown> }
              >
            }
          }
        ).chrome
        return JSON.stringify(await storage[name].get(null))
      }, area)
    try {
      await extension.clearStorage()
      bitwarden.reset({ ciphers: [] })
      await extension.seedBitwarden({ server: bitwarden, name: "Personal BW" })
      const settings = await extension.openExtensionPage("options.html#email")
      settings.setDefaultTimeout(5000)
      await settings.getByRole("button", { name: "SimpleLogin" }).click()
      await settings.getByLabel("Self-hosted URL (optional)").fill(serverUrl)
      await settings.getByLabel("API key").fill(API_KEY)
      await expect.poll(() => storedText("local")).toContain(API_KEY)
      expect(await storedText("local")).not.toContain("bitwarden.secrets.")
      expect(await storedText("session")).not.toContain(API_KEY)
      await extension.lockFromElsewhere()
      await settings.reload({ waitUntil: "networkidle" })
      await settings.getByRole("button", { name: "SimpleLogin" }).click()
      expect(await settings.getByLabel("API key").inputValue()).toBe(API_KEY)
      expect(keysReceived).toEqual([])
      const popup = await extension.openExtensionPage("popup.html?window=1")
      popup.setDefaultTimeout(5000)
      await popup.getByRole("button", { name: "Generator" }).click()
      await popup.getByRole("tab", { name: "Username" }).click()
      const generate = popup.getByRole("button", { name: "Generate alias" })
      await generate.waitFor()
      await settings.bringToFront()
      await settings.getByLabel("API key").fill("")
      await expect.poll(() => storedText("local")).not.toContain(API_KEY)
      await popup.bringToFront()
      await generate.waitFor({ state: "hidden" })
      await settings.bringToFront()
      await settings.getByLabel("API key").fill(API_KEY)
      await expect.poll(() => storedText("local")).toContain(API_KEY)
      await popup.bringToFront()
      await generate.click()
      await popup.getByText("alias-1@sl.test").waitFor()
      expect(keysReceived).toEqual([API_KEY])
      expect(await popup.getByLabel("API key").count()).toBe(0)
      await settings.bringToFront()
      await settings.getByLabel("API key").fill("")
      await expect
        .poll(() =>
          popup.getByRole("button", { name: "Regenerate" }).isDisabled(),
        )
        .toBe(true)
      expect(
        await popup
          .getByRole("button", { name: "Copy", exact: true })
          .isEnabled(),
      ).toBe(true)
      await settings.getByLabel("API key").fill(API_KEY)
      await settings.getByRole("button", { name: /DuckDuckGo/ }).click()
      await settings.getByLabel("API key").fill("duck-test-only")
      await settings.getByRole("switch", { name: /Offer DuckDuckGo/ }).waitFor()
      await popup.bringToFront()
      const service = popup.getByRole("combobox", { name: "Service" })
      await service.click()
      await popup.getByRole("option", { name: /DuckDuckGo/ }).click()
      await expect.poll(() => service.textContent()).toContain("DuckDuckGo")
      await expect
        .poll(() =>
          settings
            .getByRole("combobox", { name: "Preferred for sign-ups" })
            .textContent(),
        )
        .toContain("SimpleLogin")
      expect(await popup.getByText("alias-1@sl.test").count()).toBe(0)
      expect(keysReceived).toEqual([API_KEY])
      await popup.close()
      await settings.close()
      await extension.clearStorage()
      const standalone = await extension.openExtensionPage("options.html#email")
      await standalone.getByRole("button", { name: "SimpleLogin" }).click()
      await standalone.getByLabel("API key").fill(API_KEY)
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
        {
          Id: "sec-weak-http",
          Type: 1,
          Edit: true,
          Reprompt: 0,
          Name: bitwarden.encrypt("Legacy Router"),
          Login: {
            Username: bitwarden.encrypt("admin"),
            Password: bitwarden.encrypt("password123"),
            Uris: [
              {
                Uri: bitwarden.encrypt("http://router.example.com/login"),
                Match: null,
              },
            ],
          },
        },
        {
          Id: "sec-reuse-1",
          Type: 1,
          Edit: true,
          Reprompt: 0,
          Name: bitwarden.encrypt("Reused App One"),
          Login: {
            Username: bitwarden.encrypt("alice"),
            Password: bitwarden.encrypt(sharedPw),
            Uris: [
              {
                Uri: bitwarden.encrypt("https://one.example.com"),
                Match: null,
              },
            ],
          },
        },
        {
          Id: "sec-reuse-2",
          Type: 1,
          Edit: true,
          Reprompt: 0,
          Name: bitwarden.encrypt("Reused App Two"),
          Login: {
            Username: bitwarden.encrypt("alice"),
            Password: bitwarden.encrypt(sharedPw),
            Uris: [
              {
                Uri: bitwarden.encrypt("https://two.example.com"),
                Match: null,
              },
            ],
          },
        },
        {
          Id: "sec-reprompt",
          Type: 1,
          Edit: true,
          Reprompt: 1,
          Name: bitwarden.encrypt("Reprompt Protected"),
          Login: {
            Username: bitwarden.encrypt("root"),
            Password: bitwarden.encrypt("123456"),
            Uris: [
              {
                Uri: bitwarden.encrypt("http://protected.example.com"),
                Match: null,
              },
            ],
          },
        },
      ],
    })
    await extension.seedBitwarden({ server: bitwarden })

    const popup = await extension.openExtensionPage("popup.html")
    await popup.getByRole("button", { name: "Security checkup" }).click()
    await popup
      .getByText("Legacy Router")
      .first()
      .waitFor({ state: "visible", timeout: 10_000 })
    await popup
      .getByText("Reused App One")
      .first()
      .waitFor({ state: "visible", timeout: 5000 })
    await popup
      .getByText("Used 2 times")
      .first()
      .waitFor({ state: "visible", timeout: 5000 })
    // Reprompt-protected items stay excluded from automated audit.
    expect(await popup.getByText("Reprompt Protected").count()).toBe(0)

    expect(await popup.getByText("Legacy Router").count()).toBe(1)
    const reused = popup.getByRole("button", { name: /^Reused 2$/ })
    await reused.click()
    expect(await popup.getByText("Legacy Router").isVisible()).toBe(false)
    await popup.getByText("Reused App One").click()
    await popup.getByRole("heading", { name: "Login details" }).waitFor()
    await popup.keyboard.press("Escape")
    await reused.waitFor()
    expect(await reused.getAttribute("aria-pressed")).toBe("true")
    await expect
      .poll(() => popup.locator(":focus").textContent())
      .toContain("Reused App One")
    await popup.getByRole("button", { name: "All", exact: true }).click()
    await popup.getByText("Legacy Router").first().click()
    await popup.getByRole("heading", { name: "Login details" }).waitFor()
    await popup.keyboard.press("Escape")
    await expect
      .poll(() => popup.locator("h1").textContent())
      .toBe("Security checkup")
    await popup.getByText("Legacy Router").first().waitFor()
    await extension.lockFromElsewhere()
    await expect.poll(() => popup.getByText("Legacy Router").count()).toBe(0)
    await popup
      .getByText("Unlock Bitwarden", { exact: true })
      .waitFor({ timeout: 5000 })
    await popup.close()
  })
})
