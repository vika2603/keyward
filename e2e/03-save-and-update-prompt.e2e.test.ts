import type { Page } from "playwright-core"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { REFUSAL_HOLD_MS } from "@/background/submission-gate"
import {
  ABSENCE_WAIT_MS,
  clickOverlay,
  type ExtensionHarness,
  launchExtension,
  promptHeading,
  savePromptClosed,
} from "./harness"
import { type MockBitwardenServer, startMockBitwarden } from "./mock-bitwarden"
import {
  SERVER_SIGN_IN_PASSWORDS,
  SLOW_REPLY_MS,
  startTestSite,
  type TestSiteServer,
} from "./test-site"
import { seedTwoVaults } from "./two-vaults"

/** Fill and submit the test site's successful login form. */
async function submitLogin(page: Page, username: string, password: string) {
  await page.locator("#username").fill(username)
  await page.locator("#password").fill(password)
  await page.locator("#submit-ok").click()
}

/** Wait for the save overlay to reach the heading the scenario expects. */
async function waitForSavePrompt(page: Page, heading: string) {
  const promptFrame = page.frameLocator(`iframe[src*="save-prompt.html"]`)
  await promptHeading(promptFrame, heading).waitFor({
    state: "visible",
    timeout: 10_000,
  })
  return promptFrame
}

describe("E2E 03 — Save Prompt, Update Prompt, Submission Gate & Locked Unlock-to-Save", () => {
  let extension: ExtensionHarness
  let bitwarden: MockBitwardenServer
  let secondBitwarden: MockBitwardenServer
  let site: TestSiteServer

  beforeAll(async () => {
    bitwarden = await startMockBitwarden()
    secondBitwarden = await startMockBitwarden({
      email: "second@keyward.test",
      userId: "user-e2e-second",
    })
    site = await startTestSite()
    extension = await launchExtension()
  })

  afterAll(async () => {
    await extension?.close()
    await bitwarden?.close()
    await secondBitwarden?.close()
    await site?.close()
  })

  it("suppresses save prompt on 401 failure, fills generated password on signup, and saves edited credentials to Bitwarden", async () => {
    bitwarden.reset({ ciphers: [] })
    await extension.seedBitwarden({ server: bitwarden })

    const page = await extension.context.newPage()
    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })

    // 401 failure must be discarded by SubmissionGate.
    await page.locator("#fail-user").fill("wrong@example.test")
    await page.locator("#fail-pass").fill("WrongPass123!")
    await page.locator("#submit-fail").click()
    await page.waitForTimeout(ABSENCE_WAIT_MS)
    expect(await page.locator(`iframe[src*="save-prompt.html"]`).count()).toBe(
      0,
    )

    // Signup form: use generated strong password suggestion, submit 200, edit username & save!
    await page.goto(`${site.origin}/signup`, { waitUntil: "networkidle" })
    await page.locator("#signup-user").fill("initial@example.test")
    await page.locator("#new-pass").click()

    const menuFrame = page.frameLocator(`iframe[src*="inline-menu.html"]`)
    const suggestRow = menuFrame
      .getByRole("menuitem")
      .filter({ hasText: "Use a strong password" })
    await suggestRow.waitFor({ state: "visible", timeout: 10_000 })
    await clickOverlay(menuFrame, suggestRow)

    await expect
      .poll(async () => (await page.locator("#new-pass").inputValue()).length, {
        timeout: 5000,
      })
      .toBeGreaterThanOrEqual(12)
    const generatedPassword = await page.locator("#new-pass").inputValue()
    expect(await page.locator("#confirm-pass").inputValue()).toBe(
      generatedPassword,
    )

    await page.locator("#submit-signup").click()
    const promptFrame = await waitForSavePrompt(page, "Save this login?")

    // Edit the username inside the save prompt before clicking Save.
    const usernameInput = promptFrame.getByLabel("Username")
    await usernameInput.fill("edited-signup@example.test")
    await clickOverlay(
      promptFrame,
      promptFrame.getByRole("button", { name: "Save", exact: true }),
    )
    await savePromptClosed(page)

    await expect
      .poll(() => bitwarden.state.ciphers.length, { timeout: 10_000 })
      .toBe(1)
    const savedLogin = bitwarden.state.ciphers[0]?.Login as Record<
      string,
      unknown
    >
    expect(bitwarden.decrypt(savedLogin.Username)).toBe(
      "edited-signup@example.test",
    )
    expect(bitwarden.decrypt(savedLogin.Password)).toBe(generatedPassword)
    await page.close()
  })

  it("waits for a slow refusal of a login sent by a script, long after the worker started", async () => {
    bitwarden.reset({ ciphers: [] })
    await extension.seedBitwarden({ server: bitwarden })
    const page = await extension.context.newPage()
    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    await page.evaluate(() => {
      const send = window.fetch
      window.fetch = (path, init) => send(`${path}-slow`, init)
    })
    // The worker stops watching script requests a few seconds after it starts.
    await page.waitForTimeout(6000)
    await page.locator("#fail-user").click()
    await page.keyboard.type("wrong@example.test")
    await page.locator("#fail-pass").click()
    await page.keyboard.type("WrongPass123!")
    await page.locator("#submit-fail").click()
    await page.waitForTimeout(SLOW_REPLY_MS + ABSENCE_WAIT_MS)
    expect(await page.locator(`iframe[src*="save-prompt.html"]`).count()).toBe(
      0,
    )
    await page.close()
  })

  describe("after a sign-in the server renders", () => {
    async function signIn(password: string): Promise<Page> {
      bitwarden.reset({ ciphers: [] })
      await extension.seedBitwarden({ server: bitwarden })
      const page = await extension.context.newPage()
      await page.goto(`${site.origin}/server-sign-in`)
      await page.locator("#server-user").fill("server@example.test")
      await page.locator("#server-pass").fill(password)
      await page.locator("#submit-server").click()
      return page
    }

    it("offers no save when the server refuses the password", async () => {
      const page = await signIn("Wrong-Pass!2026")
      await page.locator("#refused").waitFor()
      await page.waitForTimeout(REFUSAL_HOLD_MS + ABSENCE_WAIT_MS)
      expect(
        await page.locator(`iframe[src*="save-prompt.html"]`).count(),
      ).toBe(0)
      await page.close()
    })

    it.each([
      ["redirects to a page that never finishes loading", "redirect"],
      ["leads on by a script of the sign-in page", "script"],
      ["shows settings with a password at the same address", "settings"],
    ] as const)(
      "offers to save it when the server %s",
      async (_what, answer) => {
        const page = await signIn(SERVER_SIGN_IN_PASSWORDS[answer])
        const promptFrame = page.frameLocator(`iframe[src*="save-prompt.html"]`)
        // Shorter than the wait for a page that never finishes loading.
        await promptHeading(promptFrame, "Save this login?").waitFor({
          timeout: 3000,
        })
        await page.close()
      },
    )
  })

  it.each([false, true])(
    "updates only the matching Bitwarden login and records its history, namesake first=%s",
    async (namesake) => {
      const record = (id: string, password: string) => ({
        Id: id,
        Type: 1,
        Edit: true,
        Reprompt: 0,
        Name: bitwarden.encrypt(id),
        Login: {
          Username: bitwarden.encrypt("changer@example.test"),
          Password: bitwarden.encrypt(password),
          Uris: [{ Uri: bitwarden.encrypt(site.origin), Match: null }],
        },
      })
      const other = record("other-login", "OtherPass!2025")
      const target = record("existing-login", "OldPass!2025")
      bitwarden.reset({ ciphers: namesake ? [other, target] : [target] })
      await extension.seedBitwarden({ server: bitwarden })

      const page = await extension.context.newPage()
      await page.goto(`${site.origin}/change-password`, {
        waitUntil: "networkidle",
      })
      await page.locator("#cp-user").fill("changer@example.test")
      await page.locator("#cp-current").fill("OldPass!2025")
      await page.locator("#cp-new").fill("BrandNewPass!2026")
      await page.locator("#cp-confirm").fill("BrandNewPass!2026")
      await page.locator("#submit-change-pw").click()

      const promptFrame = await waitForSavePrompt(
        page,
        "Update the saved password?",
      )
      await clickOverlay(
        promptFrame,
        promptFrame.getByRole("button", { name: "Update" }),
      )
      await savePromptClosed(page)

      const changed = () =>
        bitwarden.state.ciphers.find((item) => item.Id === target.Id)
      await expect
        .poll(
          () =>
            bitwarden.decrypt(
              (changed()?.Login as Record<string, unknown>)?.Password,
            ),
          { timeout: 10_000 },
        )
        .toBe("BrandNewPass!2026")
      if (namesake)
        expect(
          bitwarden.state.ciphers.find((item) => item.Id === other.Id),
        ).toEqual(other)

      const history = changed()?.PasswordHistory as
        | Record<string, unknown>[]
        | undefined
      expect(history?.length).toBe(1)
      expect(bitwarden.decrypt(history?.[0]?.Password)).toBe("OldPass!2025")
      await page.close()
    },
  )

  it("defers saving when vault is locked, unlocks inline in save prompt, and auto-saves to Bitwarden", async () => {
    bitwarden.reset({ ciphers: [] })
    await extension.seedBitwarden({ server: bitwarden, unlocked: false })

    const page = await extension.context.newPage()
    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    await submitLogin(page, "locked-user@example.test", "LockedSave!2026")

    const promptFrame = await waitForSavePrompt(
      page,
      "Unlock to save this login?",
    )

    await promptFrame
      .getByLabel("Master password")
      .fill(bitwarden.masterPassword)
    await clickOverlay(
      promptFrame,
      promptFrame.getByRole("button", { name: "Unlock and save" }),
    )
    await savePromptClosed(page)

    await expect
      .poll(() => bitwarden.state.ciphers.length, { timeout: 10_000 })
      .toBe(1)
    const savedLogin = bitwarden.state.ciphers[0]?.Login as Record<
      string,
      unknown
    >
    expect(bitwarden.decrypt(savedLogin.Username)).toBe(
      "locked-user@example.test",
    )
    expect(bitwarden.decrypt(savedLogin.Password)).toBe("LockedSave!2026")
    await page.close()
  })

  it("closes the locked prompt when the sync after an unlock elsewhere brings that login", async () => {
    const username = "other-device@example.test"
    const password = "OtherDevice!2026"
    bitwarden.reset({ ciphers: [] })
    await extension.seedBitwarden({ server: bitwarden, unlocked: false })
    bitwarden.addLogin({ username, password, uri: site.origin })

    const page = await extension.context.newPage()
    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    await submitLogin(page, username, password)
    await waitForSavePrompt(page, "Unlock to save this login?")

    const popup = await extension.openExtensionPage("popup.html?window=1")
    await popup.getByText("Unlock Bitwarden").click()
    await popup.getByLabel("Master password").fill(bitwarden.masterPassword)
    await popup.getByRole("button", { name: "Unlock", exact: true }).click()
    await savePromptClosed(page)
    expect(bitwarden.state.ciphers).toHaveLength(1)
    await popup.close()
    await page.close()
  })

  it("saves a login once to each of two vaults when one vault's save fails and the user saves again", async () => {
    bitwarden.reset({ ciphers: [] })
    secondBitwarden.reset({ ciphers: [] })
    await seedTwoVaults(
      extension,
      { server: bitwarden, name: "First Vault" },
      { server: secondBitwarden, name: "Second Vault" },
    )
    secondBitwarden.failNext({
      method: "POST",
      path: "/api/ciphers",
      kind: "reset",
    })

    const page = await extension.context.newPage()
    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    await submitLogin(page, "both@example.test", "BothVaults!2026")

    const promptFrame = await waitForSavePrompt(page, "Save this login?")
    await promptFrame.getByRole("checkbox", { name: /Second Vault/ }).click()
    const save = promptFrame.getByRole("button", { name: "Save", exact: true })
    await clickOverlay(promptFrame, save)

    await promptFrame
      .getByText("Can't reach the server.")
      .waitFor({ state: "visible", timeout: 10_000 })
    expect(bitwarden.state.ciphers).toHaveLength(1)
    expect(secondBitwarden.state.ciphers).toHaveLength(0)
    // The vault that saved the login drops out of the prompt.
    await expect
      .poll(() => promptFrame.getByText("First Vault").count(), {
        timeout: 5000,
      })
      .toBe(0)

    await clickOverlay(promptFrame, save)
    await savePromptClosed(page)
    expect(bitwarden.state.ciphers).toHaveLength(1)
    expect(secondBitwarden.state.ciphers).toHaveLength(1)
    expect(
      secondBitwarden.decrypt(
        (secondBitwarden.state.ciphers[0]?.Login as Record<string, unknown>)
          ?.Username,
      ),
    ).toBe("both@example.test")
    await page.close()
  })

  it("offers no second save to a page loaded while a save runs, and saves the login once", async () => {
    bitwarden.reset({ ciphers: [] })
    await extension.seedBitwarden({ server: bitwarden })
    bitwarden.failNext({
      method: "POST",
      path: "/api/ciphers",
      kind: "delay",
      delayMs: 4000,
    })

    const page = await extension.context.newPage()
    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    await submitLogin(page, "reload@example.test", "{{SECRET_yzfrylb8}}")

    const promptFrame = await waitForSavePrompt(page, "Save this login?")
    const save = promptFrame.getByRole("button", { name: "Save", exact: true })
    await clickOverlay(promptFrame, save)
    await expect.poll(() => save.isDisabled()).toBe(true)
    await page.reload({ waitUntil: "networkidle" })

    // A prompt that shows enabled before the first save ends is used, as a user would use it.
    let enabledPromptShown = false
    while (bitwarden.state.ciphers.length === 0) {
      const enabled = await save.isEnabled({ timeout: 100 }).catch(() => false)
      if (enabled) {
        enabledPromptShown = true
        await clickOverlay(promptFrame, save).catch(() => {})
      }
      await page.waitForTimeout(100)
    }
    await savePromptClosed(page)
    expect(enabledPromptShown).toBe(false)
    expect(bitwarden.state.ciphers).toHaveLength(1)
    await page.close()
  })

  it("honors 'Never for this site' and suppresses future save prompts", async () => {
    bitwarden.reset({ ciphers: [] })
    await extension.seedBitwarden({ server: bitwarden })

    const page = await extension.context.newPage()
    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    await submitLogin(page, "never@example.test", "NeverSave!2026")

    const promptFrame = await waitForSavePrompt(page, "Save this login?")
    await clickOverlay(
      promptFrame,
      promptFrame.getByRole("button", { name: "Never for this site" }),
    )

    await expect
      .poll(() => page.locator(`iframe[src*="save-prompt.html"]`).count(), {
        timeout: 5000,
      })
      .toBe(0)

    // Submitting again on the same site must not trigger a save prompt.
    await submitLogin(page, "never-again@example.test", "NeverSaveAgain!2026")
    await page.waitForTimeout(ABSENCE_WAIT_MS)
    expect(await page.locator(`iframe[src*="save-prompt.html"]`).count()).toBe(
      0,
    )
    await page.close()
  })
})
