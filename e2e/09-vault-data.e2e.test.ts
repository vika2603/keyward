import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type ExtensionHarness, launchExtension } from "./harness"
import { type MockBitwardenServer, startMockBitwarden } from "./mock-bitwarden"
import { startTestSite, type TestSiteServer } from "./test-site"
import { seedTwoVaults } from "./two-vaults"

/** The keys of the sync payloads the extension keeps in its IndexedDB, which are account IDs. */
function storedPayloadKeys(extension: ExtensionHarness): Promise<string[]> {
  return extension.serviceWorker.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const opening = indexedDB.open("keyward")
        opening.onerror = () => reject(opening.error)
        opening.onsuccess = () => {
          const database = opening.result
          const reading = database
            .transaction("bitwardenSyncs")
            .objectStore("bitwardenSyncs")
            .getAllKeys()
          reading.onerror = () => reject(reading.error)
          reading.onsuccess = () => {
            database.close()
            resolve(reading.result.map(String))
          }
        }
      }),
  )
}

describe("E2E 09 — Vault Data Across Accounts, the Popup and the In-Page Menu", () => {
  let extension: ExtensionHarness
  let first: MockBitwardenServer
  let second: MockBitwardenServer
  let site: TestSiteServer

  beforeAll(async () => {
    first = await startMockBitwarden()
    second = await startMockBitwarden({
      email: "second@keyward.test",
      userId: "user-e2e-second",
    })
    site = await startTestSite()
    extension = await launchExtension()
  })

  afterAll(async () => {
    await extension?.close()
    await first?.close()
    await second?.close()
    await site?.close()
  })

  /** A login for the test site, named `name`, kept on `server`. */
  function siteLogin(
    server: MockBitwardenServer,
    id: string,
    name: string,
    username: string,
  ): Record<string, unknown> {
    return {
      Id: id,
      Type: 1,
      Edit: true,
      Reprompt: 0,
      Name: server.encrypt(name),
      Login: {
        Username: server.encrypt(username),
        Password: server.encrypt("{{SECRET_wajqmm86}}"),
        Uris: [{ Uri: server.encrypt(site.origin), Match: null }],
      },
    }
  }

  it("keeps listing one account's items and its stored data when the other account signs out", async () => {
    first.reset({
      ciphers: [siteLogin(first, "first-login", "Alpha Login", "alpha@x.test")],
    })
    second.reset({
      ciphers: [siteLogin(second, "second-login", "Beta Login", "beta@x.test")],
    })
    await seedTwoVaults(
      extension,
      { server: first, name: "First Vault" },
      { server: second, name: "Second Vault" },
    )
    const firstAccountId = `${first.url}|${first.userId}`
    const secondAccountId = `${second.url}|${second.userId}`

    const popup = await extension.openExtensionPage("popup.html")
    await popup
      .getByText("Alpha Login")
      .waitFor({ state: "visible", timeout: 10_000 })
    await popup
      .getByText("Beta Login")
      .waitFor({ state: "visible", timeout: 10_000 })
    expect(await storedPayloadKeys(extension)).toEqual(
      expect.arrayContaining([firstAccountId, secondAccountId]),
    )

    const options = await extension.openExtensionPage("options.html")
    await options.getByRole("button", { name: "Sign out" }).nth(1).click()
    const confirmation = options.getByRole("alertdialog")
    await confirmation
      .getByText(/Second Vault/)
      .waitFor({ state: "visible", timeout: 5000 })
    await confirmation.getByRole("button", { name: "Sign out" }).click()
    await expect
      .poll(() => options.getByRole("button", { name: "Sign out" }).count(), {
        timeout: 10_000,
      })
      .toBe(1)
    await options.close()

    await popup.reload({ waitUntil: "networkidle" })
    await popup
      .getByText("Alpha Login")
      .waitFor({ state: "visible", timeout: 10_000 })
    expect(await popup.getByText("Beta Login").count()).toBe(0)
    const keys = await storedPayloadKeys(extension)
    expect(keys).toContain(firstAccountId)
    expect(keys).not.toContain(secondAccountId)
    await popup.close()
  })

  it("shows a login renamed in the popup under its new name in the page's menu, without a sync", async () => {
    first.reset({
      ciphers: [siteLogin(first, "renamed-login", "Old Name", "rename@x.test")],
    })
    await extension.seedBitwarden({ server: first })

    const popup = await extension.openExtensionPage("popup.html")
    await popup.getByText("Old Name").click()
    await popup.getByRole("button", { name: "Edit" }).click()
    const syncsBefore = first.state.syncCount
    await popup.getByLabel("Name", { exact: true }).fill("New Name")
    await popup.getByRole("button", { name: "Save" }).click()
    await popup
      .getByText("Login details")
      .waitFor({ state: "visible", timeout: 10_000 })
    await popup
      .getByText("New Name")
      .first()
      .waitFor({ state: "visible", timeout: 5000 })
    await popup.close()

    const page = await extension.context.newPage()
    await page.goto(`${site.origin}/login`, { waitUntil: "networkidle" })
    await page.locator("#username").click()
    const menuFrame = page.frameLocator(
      `iframe[src*="chrome-extension://${extension.extensionId}/inline-menu.html"]`,
    )
    const rows = menuFrame
      .getByRole("menuitem")
      .filter({ hasText: "rename@x.test" })
    await rows.waitFor({ state: "visible", timeout: 10_000 })
    expect(await rows.textContent()).toContain("New Name")
    expect(await rows.textContent()).not.toContain("Old Name")
    expect(first.state.syncCount).toBe(syncsBefore)
    await page.close()
  })

  it("moves a login to the other account through the Transfer view, storing one copy and trashing the original", async () => {
    first.reset({
      ciphers: [
        siteLogin(first, "moving-login", "Moving Login", "move@x.test"),
      ],
    })
    second.reset({ ciphers: [] })
    await seedTwoVaults(
      extension,
      { server: first, name: "First Vault" },
      { server: second, name: "Second Vault" },
    )

    const popup = await extension.openExtensionPage("popup.html")
    await popup.getByText("Moving Login").click()
    await popup
      .getByRole("button", { name: "Transfer to another vault" })
      .click()
    await popup
      .getByRole("switch", { name: "Remove original after transfer" })
      .click()
    await popup.getByRole("button", { name: "Move to Second Vault" }).click()
    await popup
      .getByText("Moved to Second Vault.")
      .waitFor({ state: "visible", timeout: 10_000 })

    const copies = second.state.ciphers.filter(
      (cipher) =>
        !cipher.DeletedDate && second.decrypt(cipher.Name) === "Moving Login",
    )
    expect(copies).toHaveLength(1)
    const original = first.state.ciphers.find(
      (cipher) => cipher.Id === "moving-login",
    )
    expect(original?.DeletedDate).toBeTruthy()
    await popup.close()
  })
})
