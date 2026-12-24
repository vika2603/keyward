import type { Page } from "playwright-core"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { passkeyPrfSalt } from "@/lib/providers/bitwarden/passkey-login"
import {
  ABSENCE_WAIT_MS,
  clickOverlay,
  type ExtensionHarness,
  launchExtension,
} from "./harness"
import { type MockBitwardenServer, startMockBitwarden } from "./mock-bitwarden"
import { startTestSite, type TestSiteServer } from "./test-site"

/** Choose a value from one of the inline settings. */
async function addSetting(page: Page, item: RegExp, value: string | RegExp) {
  await page.getByRole("dialog").getByRole("button", { name: item }).click()
  const menu = page.getByRole("menu")
  await menu.waitFor({ state: "visible" })
  await menu.getByText(value, { exact: typeof value === "string" }).click()
  if (await menu.locator('[role="menuitemcheckbox"]').count())
    await page.keyboard.press("Escape")
  await menu.waitFor({ state: "hidden" })
}

describe("E2E 01 — Auth, Lock/Unlock, Sync, Options & Site Rules", () => {
  let extension: ExtensionHarness
  let bitwarden: MockBitwardenServer
  let site: TestSiteServer

  beforeAll(async () => {
    bitwarden = await startMockBitwarden()
    site = await startTestSite()
    extension = await launchExtension()
  })

  afterAll(async () => {
    await extension?.close()
    await bitwarden?.close()
    await site?.close()
  })

  it("boots welcome, options, and popup pages cleanly without uncaught errors", async () => {
    await extension.clearStorage()
    for (const pageName of ["welcome.html", "options.html", "popup.html"]) {
      const page = await extension.context.newPage()
      const errors: string[] = []
      page.on("pageerror", (error) => errors.push(error.message))
      await page.goto(extension.extensionUrl(pageName), {
        waitUntil: "networkidle",
      })
      await page.locator("#root > *").first().waitFor()
      expect(errors).toEqual([])
      await page.close()
    }
  })

  it("round-trips settings and checks positive and negative domain matches", async () => {
    await extension.clearStorage({ theme: "light" })
    const settings = await extension.openExtensionPage("options.html#keys")
    settings.setDefaultTimeout(5000)
    const shortcuts = settings.getByRole("button", {
      name: "Keyboard shortcuts",
    })
    await expect
      .poll(() => shortcuts.getAttribute("aria-expanded"))
      .toBe("true")
    await expect
      .poll(() => shortcuts.evaluate((el) => el === document.activeElement))
      .toBe(true)
    await settings.keyboard.press("Space")
    await expect
      .poll(() => shortcuts.getAttribute("aria-expanded"))
      .toBe("false")
    await settings.keyboard.press("Enter")
    await expect
      .poll(() => shortcuts.getAttribute("aria-expanded"))
      .toBe("true")
    expect(
      await settings.getByRole("navigation").getByRole("link").count(),
    ).toBe(4)
    await settings.getByRole("link", { name: "Email aliases" }).click()
    await settings.getByRole("heading", { name: "Email aliases" }).waitFor()
    const changeDefault = async (length: string) => {
      await settings.getByRole("link", { name: "General", exact: true }).click()
      const defaults = settings.getByRole("dialog", {
        name: "Generated passwords",
      })
      await settings
        .getByRole("button", { name: /^Generated passwords:/ })
        .click()
      await defaults.getByRole("spinbutton", { name: "Length" }).fill(length)
      await defaults.getByRole("button", { name: "Save", exact: true }).click()
      await defaults.waitFor({ state: "hidden" })
      const backup = settings.getByRole("button", {
        name: "Back up and restore settings",
      })
      if ((await backup.getAttribute("aria-expanded")) !== "true")
        await backup.click()
    }
    await changeDefault("31")
    const download = settings.waitForEvent("download")
    await settings.getByRole("button", { name: "Export", exact: true }).click()
    const file = await download
    await changeDefault("25")
    const input = settings.locator("input[type=file]")
    await input.setInputFiles(await file.path())
    const dialog = settings.getByRole("alertdialog")
    await dialog.getByRole("button", { name: "Cancel" }).click()
    await dialog.waitFor({ state: "hidden" })
    await input.setInputFiles(await file.path())
    await dialog
      .getByRole("button", { name: "Import", exact: true })
      .press("Enter")
    await settings.getByText("Imported.", { exact: true }).waitFor()
    await settings.getByRole("link", { name: "General", exact: true }).click()
    await settings
      .getByRole("button", { name: "Generated passwords: 31 characters" })
      .waitFor()
    await settings.getByRole("link", { name: "Site rules" }).click()
    await settings.getByRole("tab", { name: "Domain matching" }).click()
    await settings.locator('[name="saved"]').fill("https://example.com")
    const page = settings.locator('[name="page"]')
    await page.fill("https://login.example.com")
    await page.press("Enter")
    await settings.getByText(/^Match ·/).waitFor()
    await page.fill("https://example.org")
    expect(await settings.getByText(/^Match ·/).count()).toBe(0)
    await page.press("Enter")
    await settings.getByText(/^No match ·/).waitFor()
    await settings.close()
  })

  it("retains both rapid save preferences after switching sections and reloading", async () => {
    await extension.clearStorage()
    const options = await extension.openExtensionPage("options.html#fill")
    options.setDefaultTimeout(5000)
    try {
      const save = options.getByRole("switch", {
        name: "Ask to save new logins",
      })
      const update = options.getByRole("switch", {
        name: "Ask to update changed passwords",
      })
      await save.waitFor()
      await options.evaluate(() => {
        for (const label of [
          "Ask to save new logins",
          "Ask to update changed passwords",
        ]) {
          document
            .querySelector<HTMLElement>(
              `[role="switch"][aria-label="${label}"]`,
            )
            ?.click()
        }
      })
      await expect
        .poll(async () => [await save.isChecked(), await update.isChecked()])
        .toEqual([false, false])
      await options.getByRole("link", { name: "Site rules" }).click()
      await options.getByRole("heading", { name: "Site rules" }).waitFor()
      await options.getByRole("link", { name: "General", exact: true }).click()
      await options.reload({ waitUntil: "networkidle" })
      expect(await save.isChecked()).toBe(false)
      expect(await update.isChecked()).toBe(false)
      await options.getByText("Ask to save new logins", { exact: true }).click()
      await expect.poll(() => save.isChecked()).toBe(true)
      expect(await update.isChecked()).toBe(false)
      await update.focus()
      await options.keyboard.press("Space")
      await expect.poll(() => update.isChecked()).toBe(true)
    } finally {
      await options.close()
    }
  })

  it("signs in to a self-hosted Bitwarden server, syncs, locks, unlocks, renames, and signs out", async () => {
    await extension.clearStorage()
    bitwarden.reset({
      ciphers: [
        {
          Id: "signin-login-1",
          Type: 1,
          Edit: true,
          Reprompt: 0,
          Name: bitwarden.encrypt("Signed-In Site"),
          Login: {
            Username: bitwarden.encrypt("signedin@example.test"),
            Password: bitwarden.encrypt("S1gnedIn!Strong#9"),
            Uris: [{ Uri: bitwarden.encrypt(site.origin), Match: null }],
          },
        },
      ],
    })

    // 1. Real Bitwarden self-hosted sign-in via Options -> Vaults -> Sign in.
    const options = await extension.openExtensionPage("options.html")
    options.setDefaultTimeout(5000)
    await openSignIn(options, bitwarden.url)
    // Waits for the real PBKDF2 prelogin, token and first sync to show the account row.
    await signInWithMasterPassword(options, bitwarden)
    expect(bitwarden.state.syncCount).toBeGreaterThanOrEqual(1)

    // 2. Rename account in Options.
    await options.getByRole("button", { name: "Rename" }).click()
    await options.getByRole("textbox", { name: "Name" }).fill("Personal BW")
    await options.getByRole("button", { name: "Save" }).click()
    await options
      .getByText("Personal BW")
      .first()
      .waitFor({ state: "visible", timeout: 5000 })

    // 3. Open popup -> verify synced login, manual sync (/revision-date), lock, and unlock.
    const popup = await extension.openExtensionPage("popup.html")
    await popup
      .getByText("Signed-In Site")
      .waitFor({ state: "visible", timeout: 10_000 })

    const checksBefore = bitwarden.state.revisionDateChecks
    await popup.getByRole("button", { name: "Sync vaults" }).click()
    await expect
      .poll(() => bitwarden.state.revisionDateChecks, { timeout: 5000 })
      .toBeGreaterThan(checksBefore)

    // Lock all vaults -> popup shows Unlock Bitwarden card.
    await popup.getByRole("button", { name: "Lock all" }).click()
    await popup
      .getByText("Unlock Bitwarden")
      .waitFor({ state: "visible", timeout: 10_000 })

    // Unlock using master password -> synced login is visible again.
    await popup.getByText("Unlock Bitwarden").click()
    await popup.getByLabel("Master password").fill(bitwarden.masterPassword)
    await popup.getByRole("button", { name: "Unlock" }).click()
    await popup
      .getByText("Signed-In Site")
      .waitFor({ state: "visible", timeout: 10_000 })
    await popup.close()

    // 4. Sign out from Options -> account disappears.
    await options.reload({ waitUntil: "networkidle" })
    await options.getByRole("button", { name: "Sign out" }).click()
    await options
      .getByRole("alertdialog")
      .getByRole("button", { name: "Sign out" })
      .click()
    await options
      .getByRole("button", { name: "Sign in", exact: true })
      .waitFor({ state: "visible", timeout: 10_000 })
    await options.close()
  })

  it("switches UI language live and enforces per-site disabled rules", async () => {
    bitwarden.reset({
      ciphers: [
        {
          Id: "rule-login",
          Type: 1,
          Edit: true,
          Reprompt: 0,
          Name: bitwarden.encrypt("Localhost Login"),
          Login: {
            Username: bitwarden.encrypt("rule-user@example.test"),
            Password: bitwarden.encrypt("RulePass!99"),
            Uris: [{ Uri: bitwarden.encrypt(site.origin), Match: null }],
          },
        },
      ],
    })
    const longVaultName =
      "someone@example.test · vault.long-self-hosted-name.ts.net"
    await extension.seedBitwarden({ server: bitwarden, name: longVaultName })

    const options = await extension.openExtensionPage("options.html")
    options.setDefaultTimeout(5000)

    // Add a rule turning Keyward off, with localhost taking it on.
    await options.getByRole("link", { name: "Site rules" }).click()
    await options.getByRole("tab", { name: "Shared rules" }).click()
    await options.getByRole("button", { name: "Add rule" }).click()

    await options
      .getByRole("textbox", { name: "Name", exact: true })
      .fill("Quiet")

    // A long vault name in the save targets must not widen the form past the dialog.
    await addSetting(
      options,
      /^Default save vaults/,
      new RegExp(longVaultName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    )
    await options
      .getByRole("button", { name: /^Default save vaults:/ })
      .waitFor({ state: "visible" })
    const dialogBox = await options
      .locator("[data-slot=dialog-content]")
      .boundingBox()
    const formBox = await options
      .locator("[data-slot=dialog-content] form")
      .boundingBox()
    expect(dialogBox).not.toBeNull()
    expect(formBox).not.toBeNull()
    if (dialogBox && formBox)
      expect(formBox.x + formBox.width).toBeLessThanOrEqual(
        dialogBox.x + dialogBox.width,
      )

    // Turning Keyward off takes away where new logins are saved.
    await addSetting(options, /^Keyward/, "Keyward off")
    expect(
      await options
        .getByRole("button", { name: /^Default save vaults:/ })
        .count(),
    ).toBe(0)

    // Enter adds the site typed, and with nothing typed saves the rule.
    const sitesField = options.getByLabel("Sites using this rule")
    await sitesField.fill("localhost")
    await sitesField.press("Enter")
    await options
      .getByRole("button", { name: "Remove localhost" })
      .waitFor({ state: "visible" })
    await sitesField.press("Enter")
    await options
      .getByRole("dialog")
      .waitFor({ state: "hidden", timeout: 5000 })
    await options
      .getByRole("listitem", { name: "Quiet" })
      .getByText("Keyward off")
      .waitFor({ state: "visible", timeout: 5000 })
    // The site the rule named is listed on its own, taking the rule on.
    await options.getByRole("tab", { name: "Websites" }).click()
    await options
      .getByRole("listitem", { name: "localhost" })
      .getByRole("button", { name: "Edit localhost" })
      .waitFor({ state: "visible", timeout: 5000 })

    // Looking the page up names the rule and the site each item comes from.
    await options.getByLabel("Web address").fill(`${site.origin}/login`)
    await options
      .getByRole("button", { name: "Quiet · localhost", exact: true })
      .waitFor({ state: "visible", timeout: 5000 })
    const address = options.getByLabel("Web address", { exact: true })
    await options.getByRole("button", { name: "Clear web address" }).click()
    expect(await address.inputValue()).toBe("")
    expect(
      await address.evaluate((field) => field === document.activeElement),
    ).toBe(true)
    await address.fill("https://another.example")
    await address.press("Escape")
    expect(await address.inputValue()).toBe("")

    // Visit /login -> Keyward must NOT open an inline menu when disabled by site rule.
    const webPage = await extension.context.newPage()
    await webPage.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    await webPage.locator("#username").click()
    await webPage.waitForTimeout(ABSENCE_WAIT_MS)
    const disabledMenuCount = await webPage
      .locator(`iframe[src*="inline-menu.html"]`)
      .count()
    expect(disabledMenuCount).toBe(0)
    await webPage.close()

    // Deleting the rule takes along the site that set nothing else; undo brings both back.
    await options.getByRole("tab", { name: "Shared rules" }).click()
    await options.getByRole("button", { name: "Actions for Quiet" }).click()
    await options.getByRole("menuitem", { name: "Delete rule Quiet" }).click()
    await options.getByText("No rules yet.").waitFor({ state: "visible" })
    await options.getByRole("tab", { name: "Websites" }).click()
    await options
      .getByText("No sites yet.")
      .waitFor({ state: "visible", timeout: 5000 })
    await options.getByRole("button", { name: "Undo" }).click()
    await options
      .getByRole("listitem", { name: "localhost" })
      .getByRole("button", { name: "Edit localhost" })
      .waitFor({ state: "visible", timeout: 5000 })
    await options.getByRole("tab", { name: "Shared rules" }).click()
    await options.getByRole("button", { name: "Actions for Quiet" }).click()
    await options.getByRole("menuitem", { name: "Delete rule Quiet" }).click()
    await options
      .getByText("No rules yet.")
      .waitFor({ state: "visible", timeout: 5000 })

    // Switch language to 简体中文 and verify headings translate immediately.
    await options.getByRole("link", { name: "General", exact: true }).click()
    await options.getByRole("button", { name: "简体中文" }).click()
    await options
      .getByRole("heading", { name: "外观", exact: true })
      .waitFor({ state: "visible", timeout: 5000 })

    // Restore English.
    await options.getByRole("button", { name: "English" }).click()
    await options
      .getByRole("heading", { name: "Appearance", exact: true })
      .waitFor({ state: "visible", timeout: 5000 })
    await options.close()
  })

  it("signs in with a passkey, asked for in a window of the web vault", async () => {
    await extension.clearStorage()
    bitwarden.reset({
      ciphers: [
        {
          Id: "passkey-signin-login",
          Type: 1,
          Edit: true,
          Reprompt: 0,
          Name: bitwarden.encrypt("Passkey Sign-In Site"),
          Login: {
            Username: bitwarden.encrypt("passkey@example.test"),
            Password: bitwarden.encrypt("Passk3y!Strong#1"),
            Uris: [{ Uri: bitwarden.encrypt(site.origin), Match: null }],
          },
        },
      ],
    })
    const webVault = localServer(bitwarden)
    const options = await extension.openExtensionPage("options.html")
    options.setDefaultTimeout(5000)
    await openSignIn(options, webVault)

    // Keyward opens the web vault in a window; while its page still loads, the account's passkey
    // is made there on a virtual authenticator, as the web vault itself would make it.
    const releaseVaultPage = bitwarden.holdVaultPage()
    const vaultWindow = extension.context.waitForEvent("page", {
      predicate: (page) => page.url().startsWith(webVault),
    })
    await options
      .getByRole("button", { name: "Sign in with a passkey" })
      .click()
    const vaultPage = await vaultWindow
    await vaultPage.waitForLoadState("domcontentloaded")
    await vaultPage.bringToFront()
    await bitwarden.registerSignInPasskey(await makeAccountPasskey(vaultPage))
    releaseVaultPage()

    await options
      .getByText(bitwarden.email)
      .first()
      .waitFor({ state: "visible", timeout: 15_000 })
    // The server saw its own web vault ask, not the extension.
    expect(bitwarden.state.passkeyOrigins).toEqual([webVault])
    expect(vaultPage.isClosed()).toBe(true)

    // The user key came from the passkey alone: the synced login decrypts.
    const popup = await extension.openExtensionPage("popup.html")
    await popup
      .getByText("Passkey Sign-In Site")
      .waitFor({ state: "visible", timeout: 10_000 })
    await popup.close()
    await options.close()
    await extension.clearStorage()
  })

  it("completes two-step login with a passkey, asked for in a window of the web vault", async () => {
    await extension.clearStorage()
    bitwarden.reset()
    bitwarden.requireSecurityKey()
    const webVault = localServer(bitwarden)
    const options = await extension.openExtensionPage("options.html")
    options.setDefaultTimeout(5000)
    await openSignIn(options, webVault)
    await options.getByLabel("Email").fill(bitwarden.email)
    await options.getByLabel("Master password").fill(bitwarden.masterPassword)
    await options
      .getByRole("button", { name: "Sign in", exact: true })
      .last()
      .click()

    // As for a passkey sign-in, the key is made in the web vault window while its page loads.
    const releaseVaultPage = bitwarden.holdVaultPage()
    const vaultWindow = extension.context.waitForEvent("page", {
      predicate: (page) => page.url().startsWith(webVault),
    })
    await options
      .getByRole("button", { name: "Continue with a passkey or security key" })
      .click()
    const vaultPage = await vaultWindow
    await vaultPage.waitForLoadState("domcontentloaded")
    await vaultPage.bringToFront()
    await makeAccountPasskey(vaultPage)
    releaseVaultPage()

    await options
      .getByText(bitwarden.email)
      .first()
      .waitFor({ state: "visible", timeout: 15_000 })
    expect(bitwarden.state.passkeyOrigins).toEqual([webVault])
    expect(vaultPage.isClosed()).toBe(true)
    await options.close()
    await extension.clearStorage()
  })

  it("unlocks with a passkey set up for vault encryption, without the server", async () => {
    await extension.clearStorage()
    bitwarden.reset({
      ciphers: [
        {
          Id: "passkey-unlock-login",
          Type: 1,
          Edit: true,
          Reprompt: 0,
          Name: bitwarden.encrypt("Passkey Unlock Site"),
          Login: {
            Username: bitwarden.encrypt("unlock@example.test"),
            Password: bitwarden.encrypt("Unl0ck!Strong#2"),
            Uris: [{ Uri: bitwarden.encrypt(site.origin), Match: null }],
          },
        },
      ],
    })
    // Signed in with the master password first.
    const options = await extension.openExtensionPage("options.html")
    options.setDefaultTimeout(5000)
    await openSignIn(options, localServer(bitwarden))
    await signInWithMasterPassword(options, bitwarden)
    await options.close()

    // The popup holds the passkey: unlocking asks no server, so the extension page asks itself.
    // Once synced again, the account lists it as a passkey that unlocks.
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(5000)
    await popup.bringToFront()
    await bitwarden.registerSignInPasskey(await makeAccountPasskey(popup))
    const syncsBefore = bitwarden.state.syncCount
    await popup.getByRole("button", { name: "Sync vaults" }).click()
    await expect
      .poll(() => bitwarden.state.syncCount, { timeout: 5000 })
      .toBeGreaterThan(syncsBefore)
    await popup.getByRole("button", { name: "Lock all" }).click()
    await popup.getByText("Unlock Bitwarden").click()
    await popup.getByRole("button", { name: "Unlock with a passkey" }).click()
    await popup
      .getByText("Passkey Unlock Site")
      .waitFor({ state: "visible", timeout: 10_000 })
    expect(bitwarden.state.passkeyOrigins).toEqual([])
    await popup.close()
    await extension.clearStorage()
  })

  it("unlocks an account with the master password another vault keeps for it", async () => {
    const kept = await startMockBitwarden({
      email: "kept@keyward.test",
      masterPassword: "KeptMaster!2026#E2E",
      userId: "user-kept-account",
    })
    try {
      kept.reset({
        ciphers: [
          {
            Id: "kept-vault-login",
            Type: 1,
            Edit: true,
            Reprompt: 0,
            Name: kept.encrypt("Kept Vault Site"),
            Login: {
              Username: kept.encrypt("kept-user@example.test"),
              Password: kept.encrypt("Kept!Site#2026"),
              Uris: [{ Uri: kept.encrypt(site.origin), Match: null }],
            },
          },
        ],
      })
      // The other account keeps a login for the first one's server under its email address.
      bitwarden.reset({
        ciphers: [
          {
            Id: "kept-master-password",
            Type: 1,
            Edit: true,
            Reprompt: 0,
            Name: bitwarden.encrypt("My other Bitwarden"),
            Login: {
              Username: bitwarden.encrypt(kept.email),
              Password: bitwarden.encrypt(kept.masterPassword),
              Uris: [{ Uri: bitwarden.encrypt(kept.url), Match: null }],
            },
          },
        ],
      })
      await extension.seedBitwarden({ server: kept, unlocked: false })
      const options = await extension.openExtensionPage("options.html")
      options.setDefaultTimeout(5000)
      await options.getByRole("button", { name: "Add account" }).click()
      await options.getByRole("button", { name: /Server:/ }).click()
      await options.getByRole("menuitem", { name: "Self-hosted" }).click()
      await options.getByLabel("Server URL").fill(localServer(bitwarden))
      await options.getByRole("button", { name: "Save" }).click()
      await signInWithMasterPassword(options, bitwarden)
      await options.close()

      const popup = await extension.openExtensionPage("popup.html")
      popup.setDefaultTimeout(5000)
      await popup.getByRole("button", { name: /^Unlock Bitwarden/ }).click()
      const fromVault = popup.getByRole("button", {
        name: `Unlock with ${bitwarden.email}`,
      })
      await fromVault.waitFor({ state: "visible" })
      // The button keeps within the popup, however long the other vault's name is.
      const [button, viewport] = [
        await fromVault.boundingBox(),
        popup.viewportSize(),
      ]
      expect(
        button && viewport && button.x + button.width <= viewport.width,
      ).toBe(true)
      await fromVault.click()
      await popup
        .getByText("Kept Vault Site")
        .waitFor({ state: "visible", timeout: 10_000 })
      await popup.close()
    } finally {
      await kept.close()
      await extension.clearStorage()
    }
  })

  it("unlocks from a locked save prompt with a passkey and saves the login", async () => {
    await extension.clearStorage()
    bitwarden.reset({ ciphers: [] })
    // A virtual authenticator serves only its own tab, so the passkey is made in the tab the prompt
    // shows in. With no account yet, the page's passkey request goes to the browser.
    const page = await extension.context.newPage()
    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    const passkey = await makeAccountPasskey(page)

    const options = await extension.openExtensionPage("options.html")
    options.setDefaultTimeout(5000)
    await openSignIn(options, localServer(bitwarden))
    await signInWithMasterPassword(options, bitwarden)
    await options.close()
    await bitwarden.registerSignInPasskey(passkey)
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(5000)
    const syncsBefore = bitwarden.state.syncCount
    await popup.getByRole("button", { name: "Sync vaults" }).click()
    await expect
      .poll(() => bitwarden.state.syncCount, { timeout: 5000 })
      .toBeGreaterThan(syncsBefore)
    await popup.getByRole("button", { name: "Lock all" }).click()
    await popup.close()

    await page.bringToFront()
    await page.locator("#username").fill("passkey-save@example.test")
    await page.locator("#password").fill("PasskeySave!2026")
    await page.locator("#submit-ok").click()
    const promptFrame = page.frameLocator(`iframe[src*="save-prompt.html"]`)
    await promptFrame
      .getByRole("heading", { name: "Unlock to save this login?" })
      .waitFor({ state: "visible", timeout: 10_000 })
    await clickOverlay(
      promptFrame,
      promptFrame.getByRole("button", { name: "Unlock with a passkey" }),
    )

    await expect
      .poll(() => bitwarden.state.ciphers.length, { timeout: 10_000 })
      .toBe(1)
    const savedLogin = bitwarden.state.ciphers[0]?.Login as Record<
      string,
      unknown
    >
    expect(bitwarden.decrypt(savedLogin.Username)).toBe(
      "passkey-save@example.test",
    )
    expect(bitwarden.decrypt(savedLogin.Password)).toBe("PasskeySave!2026")
    await page.close()
    await extension.clearStorage()
  })
})

/**
 * Makes the account's passkey on a virtual authenticator in `page`, as the web vault would, under
 * the relying party `localhost`, and reads its PRF output for Bitwarden's sign-in salt.
 */
async function makeAccountPasskey(
  page: Page,
): Promise<{ credentialId: string; prfOutput: Uint8Array<ArrayBuffer> }> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("WebAuthn.enable")
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      ctap2Version: "ctap2_1",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      hasPrf: true,
      automaticPresenceSimulation: true,
    },
  })
  const salt = await passkeyPrfSalt()
  const passkey = await page.evaluate(async (encodedSalt) => {
    const created = await navigator.credentials.create({
      publicKey: {
        rp: { id: "localhost", name: "Mock Bitwarden" },
        user: {
          id: new Uint8Array(16),
          name: "e2e@keyward.test",
          displayName: "E2E",
        },
        challenge: new Uint8Array(32),
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: {
          residentKey: "required",
          userVerification: "required",
        },
        extensions: { prf: {} },
      },
    })
    if (!(created instanceof PublicKeyCredential)) throw new Error("No passkey")
    const asserted = await navigator.credentials.get({
      publicKey: {
        rpId: "localhost",
        challenge: new Uint8Array(32),
        allowCredentials: [{ type: "public-key", id: created.rawId }],
        userVerification: "required",
        extensions: {
          prf: {
            eval: {
              first: Uint8Array.fromBase64(encodedSalt, {
                alphabet: "base64url",
              }),
            },
          },
        },
      },
    })
    if (!(asserted instanceof PublicKeyCredential))
      throw new Error("No assertion")
    const output = asserted.getClientExtensionResults().prf?.results?.first
    if (!(output instanceof ArrayBuffer)) throw new Error("No PRF output")
    return { credentialId: created.id, prf: new Uint8Array(output).toBase64() }
  }, salt)
  return {
    credentialId: passkey.credentialId,
    prfOutput: Uint8Array.fromBase64(passkey.prf),
  }
}

/** The mock server as `localhost` rather than 127.0.0.1, since a relying party ID is a domain. */
function localServer(bitwarden: MockBitwardenServer): string {
  return bitwarden.url.replace("127.0.0.1", "localhost")
}

/** Opens the sign-in form from the settings page, for the self-hosted server at `address`. */
async function openSignIn(options: Page, address: string): Promise<void> {
  await options.getByRole("button", { name: "Sign in" }).click()
  await options.getByRole("button", { name: /Server:/ }).click()
  await options.getByRole("menuitem", { name: "Self-hosted" }).click()
  await options.getByLabel("Server URL").fill(address)
  await options.getByRole("button", { name: "Save" }).click()
}

/** Signs in with the mock account's master password; done once the account is listed. */
async function signInWithMasterPassword(
  options: Page,
  bitwarden: MockBitwardenServer,
): Promise<void> {
  await options.getByLabel("Email").fill(bitwarden.email)
  await options.getByLabel("Master password").fill(bitwarden.masterPassword)
  await options
    .getByRole("button", { name: "Sign in", exact: true })
    .last()
    .click()
  await options
    .getByText(bitwarden.email)
    .first()
    .waitFor({ state: "visible", timeout: 15_000 })
}
