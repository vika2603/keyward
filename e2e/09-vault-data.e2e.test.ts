import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type ExtensionHarness, launchExtension } from "./harness"
import { documentLayoutFaults } from "./layout-faults"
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

  it("scopes folders, search, add and lock to the selected Bitwarden account", async () => {
    const studio = "studio@keyward.test"
    for (const [server, title] of [
      [first, "Home Portal"],
      [second, "Work Portal"],
    ] as const) {
      server.reset({
        folders: [
          { Id: "shared-id", Name: server.encrypt("Projects/Infra") ?? "" },
          { Id: "archive-id", Name: server.encrypt("Projects/Storage") ?? "" },
        ],
        ciphers: [
          {
            ...siteLogin(server, "portal", title, "alex"),
            FolderId: "shared-id",
          },
        ],
      })
    }
    await seedTwoVaults(
      extension,
      { server: first, name: "Personal" },
      { server: second, name: studio },
    )
    const popup = await extension.openExtensionPage("popup.html")
    await popup.setViewportSize({ width: 380, height: 600 })
    const button = (name: string) =>
      popup.getByRole("button", { name, exact: true })
    const home = popup.getByText("Home Portal", { exact: true })
    const work = popup.getByText("Work Portal", { exact: true })
    await work.waitFor()
    await button("Tree view").click()
    const parents = button("Projects")
    await parents.first().waitFor()
    await parents.first().click({ button: "right" })
    const menu = popup.getByRole("menu")
    const shot = async (view: string) => {
      if (process.env.KEYWARD_UI_SHOTS_DIR)
        await popup.screenshot({
          path: `${process.env.KEYWARD_UI_SHOTS_DIR}/bw-${view}.png`,
          animations: "disabled",
        })
    }
    await menu.getByText("Collapse", { exact: true }).waitFor()
    expect(await menu.getByText("Delete folder").count()).toBe(0)
    await shot("parent")
    await popup.keyboard.press("Escape")
    await menu.waitFor({ state: "hidden" })
    await popup.mouse.move(3, 3)
    await shot("tree")
    // Both accounts even have the same item and folder IDs. The second account is off limits.
    const otherStorage = button("Projects/Storage").last()
    await home.hover()
    await popup.mouse.down()
    await otherStorage.hover()
    await otherStorage.hover()
    await popup.locator("[data-dragging]").waitFor({ timeout: 2000 })
    expect(await otherStorage.getAttribute("data-drop-target")).toBeNull()
    await popup.mouse.up()
    await popup.locator("[data-dragging]").waitFor({ state: "detached" })
    expect(first.state.ciphers[0]?.FolderId).toBe("shared-id")
    expect(second.state.ciphers[0]?.FolderId).toBe("shared-id")
    await button("Personal").click()
    const search = popup.getByPlaceholder("Search")
    await search.fill("portal")
    await home.waitFor()
    await work.waitFor()
    await search.fill("")
    await parents.first().waitFor()
    await home.waitFor({ state: "hidden" })
    await button("Personal").click()
    await button(studio).click({ button: "right" })
    await menu.getByText("Show only this account").click()
    await home.waitFor({ state: "hidden" })
    await work.waitFor()
    await shot("studio")
    expect(await popup.evaluate(documentLayoutFaults)).toEqual([])
    await search.fill("portal")
    await work.waitFor()
    expect(await home.count()).toBe(0)
    await search.fill("")
    await button("Projects/Infra").click({ button: "right" })
    await menu.getByText("Filter by this folder").click()
    await work.waitFor()
    await button("Clear filters").waitFor()
    await shot("filtered")
    expect(await popup.evaluate(documentLayoutFaults)).toEqual([])
    await button("Clear filters").click()
    await button("Bitwarden account").click()
    await shot("accounts")
    await popup.getByRole("menuitemradio", { name: "All accounts" }).click()
    await home.waitFor()
    await work.waitFor()
    await button("View as").click()
    await popup.getByRole("menuitemradio", { name: "List view" }).click()
    await button("Bitwarden account").click()
    await popup.getByRole("menuitemradio", { name: studio }).click()
    await home.waitFor({ state: "hidden" })
    await button("Add item").click()
    const destination = popup.getByRole("combobox", { name: "Save to" })
    await destination.getByText(studio).waitFor({ timeout: 4000 })
    await popup.getByRole("tab", { name: "Secure note" }).click()
    await destination.getByText(studio).waitFor({ timeout: 4000 })
    await button("Back").click()
    await work.waitFor()
    expect(await home.count()).toBe(0)
    await button("Bitwarden account").click()
    await popup
      .getByRole("menuitem", { name: `Lock ${studio}`, exact: true })
      .click()
    await popup
      .getByText("Unlock Bitwarden", { exact: true })
      .waitFor({ timeout: 4000 })
    await shot("locked")
    expect(await home.count()).toBe(0)
    expect(await button("Add item").isDisabled()).toBe(true)
    await button("Bitwarden account").click()
    await popup.getByRole("menuitemradio", { name: "All accounts" }).click()
    await home.waitFor()
    expect(await work.count()).toBe(0)
    await popup.close()
  })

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
    await popup.getByRole("button", { name: "More actions" }).click()
    await popup
      .getByRole("menuitem", { name: "Transfer to another vault" })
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
