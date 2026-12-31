import { describe, expect } from "vitest"
import { suiteTest as it, openSitePage } from "./fixtures"
import type { ExtensionHarness } from "./harness"
import { documentLayoutFaults, saveShot } from "./layout-faults"
import {
  buttonNamed,
  byRole,
  exactText,
  expectCount,
  expectInput,
  named,
  roleWithText,
} from "./locators"
import { loginCipher, type MockBitwardenServer } from "./mock-bitwarden"
import type { TestSiteServer } from "./test-site"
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

  it.beforeAll(({ browser, server, secondServer, testSite }) => {
    extension = browser
    first = server
    second = secondServer
    site = testSite
  })

  /** A login for the test site, named `name`, kept on `server`. */
  function siteLogin(
    server: MockBitwardenServer,
    id: string,
    name: string,
    username: string,
  ): Record<string, unknown> {
    return loginCipher(server, {
      id,
      name,
      username,
      password: "{{SECRET_wajqmm86}}",
      uri: site.origin,
    })
  }

  it("copies a folder between unlocked test vaults", async () => {
    first.reset({
      folders: [{ Id: "team", Name: first.encrypt("Team") ?? "" }],
      ciphers: [
        {
          ...siteLogin(first, "portal", "Work Portal", "alex"),
          FolderId: "team",
        },
      ],
    })
    second.reset({ ciphers: [] })
    await seedTwoVaults(
      extension,
      { server: first, name: "Source" },
      { server: second, name: "Destination" },
    )
    const settings = await extension.openExtensionPage("options.html#vaults", {
      timeout: 6000,
    })
    const dialog = settings.locator('[data-slot="dialog-content"]')
    await buttonNamed(settings, "Migrate").click()
    await byRole(dialog, "combobox", "Folder").click()
    await byRole(settings, "option", "Team").click()
    await byRole(dialog, "switch", "Move").click()
    const start = byRole(dialog, "button", "Start migration")
    await start.click()
    const warning = settings.getByRole("alertdialog")
    await warning.waitFor()
    await settings.keyboard.press("Escape")
    await warning.waitFor({ state: "hidden" })
    await byRole(dialog, "switch", "Move").click()
    await start.click()
    await settings.getByText(/^Done:/).waitFor()
    expect(first.state.ciphers).toHaveLength(1)
    expect(second.state.ciphers).toHaveLength(1)
    await extension.lockFromElsewhere()
    await expect
      .poll(() => buttonNamed(settings, "Migrate").isDisabled())
      .toBe(true)
    await settings.close()
  })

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
    const popup = await extension.openExtensionPage("popup.html", {
      viewport: { width: 380, height: 600 },
    })
    const button = (name: string) => buttonNamed(popup, name)
    const home = exactText(popup, "Home Portal")
    const work = exactText(popup, "Work Portal")
    await button("Folder options").click()
    await byRole(popup, "menuitem", "Expand all").click()
    await popup.getByRole("menu").waitFor({ state: "detached" })
    await work.waitFor()
    const parents = button("Projects")
    await parents.first().waitFor()
    await parents.first().click({ button: "right" })
    const menu = popup.getByRole("menu")
    const shot = async (view: string) => {
      await saveShot(popup, `bw-${view}`)
    }
    await exactText(menu, "Collapse").waitFor()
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
    await work.click()
    await button("Projects/Infra").click()
    await button("Clear filters").waitFor()
    expect(await search.inputValue()).toBe("")
    await work.waitFor()
    expect(await home.count()).toBe(0)
    await button("Projects/Infra").click()
    await byRole(popup, "menuitemradio", "Projects/Storage").waitFor()
    expect(
      await byRole(popup, "menuitemradio", "Projects/Storage").textContent(),
    ).toContain("Projects/Storage")
    await popup.keyboard.press("Escape")
    await button("Bitwarden account").click()
    await byRole(popup, "menuitemradio", "All accounts").click()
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
    await button("Add item").click()
    const folder = named(popup, "combobox", "Folder")
    await folder.getByTitle("Projects/Infra").waitFor({ timeout: 4000 })
    await byRole(popup, "tab", "Secure note").click()
    await folder.getByTitle("Projects/Infra").waitFor({ timeout: 4000 })
    await popup.locator("#note-name").fill("Infrastructure inventory")
    await shot("add-in-folder")
    await button("Save").click()
    await exactText(popup, "Infrastructure inventory").waitFor({
      timeout: 5000,
    })
    expect(
      second.state.ciphers.some(
        (item) => item.Id !== "portal" && item.FolderId === "shared-id",
      ),
    ).toBe(true)
    expect(first.state.ciphers).toHaveLength(1)
    await popup.locator('[data-slot="toast-close"]').click({ timeout: 2500 })
    const show = named(popup, "combobox", "Show")
    await show.click()
    await byRole(popup, "option", "Secure notes").click()
    await button("Add item").click()
    await popup.locator("#note-name").waitFor({ timeout: 4000 })
    await folder.getByTitle("Projects/Infra").waitFor({ timeout: 4000 })
    await byRole(popup, "combobox", "Save to").click()
    await byRole(popup, "option", "Personal").click()
    await folder.getByText("No folder").waitFor({ timeout: 4000 })
    await button("Back").click()
    await show.click()
    await named(popup, "option", "All").click()
    await button("Clear filters").click()
    await button("Bitwarden account").click()
    await shot("accounts")
    await byRole(popup, "menuitemradio", "All accounts").click()
    await home.waitFor()
    await work.waitFor()
    await button("Bitwarden account").click()
    await byRole(popup, "menuitemradio", studio).click()
    await search.fill("Home Portal")
    await button("Search all accounts").waitFor()
    expect(await home.count()).toBe(0)
    await shot("search-scope")
    await button("Search all accounts").click()
    await home.waitFor()
    expect(await search.inputValue()).toBe("Home Portal")
    expect(await work.count()).toBe(0)
    await search.fill("")
    await work.waitFor()
    await button("Bitwarden account").click()
    await byRole(popup, "menuitemradio", studio).click()
    await home.waitFor({ state: "hidden" })
    await button("Add item").click()
    const destination = byRole(popup, "combobox", "Save to")
    await destination.getByText(studio).waitFor({ timeout: 4000 })
    await byRole(popup, "tab", "Secure note").click()
    await destination.getByText(studio).waitFor({ timeout: 4000 })
    await popup.locator("#note-name").fill("Team note")
    await destination.click()
    await byRole(popup, "option", "Personal").click()
    await byRole(popup, "tab", "Login").click()
    await byRole(popup, "tab", "Secure note").click()
    await destination.getByText("Personal").waitFor({ timeout: 4000 })
    await expectInput(popup.locator("#note-name"), "Team note")
    await button("Back").click()
    await work.waitFor()
    expect(await home.count()).toBe(0)
    await button("Bitwarden account").click()
    await byRole(popup, "menuitemradio", "All accounts").waitFor()
    expect(await byRole(popup, "menuitem", `Lock ${studio}`).count()).toBe(0)
    await popup.keyboard.press("Escape")
    await button("Keyward menu").click()
    await named(popup, "menuitem", `Lock ${studio}`).click()
    await exactText(popup, "Unlock Bitwarden").waitFor({ timeout: 4000 })
    await shot("locked")
    expect(await home.count()).toBe(0)
    expect(await button("Add item").isDisabled()).toBe(true)
    await button("Bitwarden account").click()
    await byRole(popup, "menuitemradio", "All accounts").click()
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
    await popup.getByText("Alpha Login").waitFor({ timeout: 10_000 })
    await popup.getByText("Beta Login").waitFor({ timeout: 10_000 })
    expect(await storedPayloadKeys(extension)).toEqual(
      expect.arrayContaining([firstAccountId, secondAccountId]),
    )

    const options = await extension.openExtensionPage("options.html")
    await byRole(options, "button", "Sign out").nth(1).click()
    const confirmation = options.getByRole("alertdialog")
    await confirmation.getByText(/Second Vault/).waitFor({ timeout: 5000 })
    await byRole(confirmation, "button", "Sign out").click()
    await expectCount(byRole(options, "button", "Sign out"), 1, 10_000)
    await options.close()

    await popup.reload({ waitUntil: "networkidle" })
    await popup.getByText("Alpha Login").waitFor({ timeout: 10_000 })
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
    await byRole(popup, "button", "Edit").click()
    const syncsBefore = first.state.syncCount
    await popup.getByLabel("Name", { exact: true }).fill("New Name")
    await byRole(popup, "button", "Save").click()
    await popup.getByText("Login details").waitFor({ timeout: 10_000 })
    await popup.getByText("New Name").first().waitFor({ timeout: 5000 })
    await popup.close()

    const page = await openSitePage(extension, site.origin, "login")
    await page.locator("#username").click()
    const menuFrame = page.frameLocator(
      `iframe[src*="chrome-extension://${extension.extensionId}/inline-menu.html"]`,
    )
    const rows = roleWithText(menuFrame, "menuitem", "rename@x.test")
    await rows.waitFor({ timeout: 10_000 })
    expect(await rows.textContent()).toContain("New Name")
    expect(await rows.textContent()).not.toContain("Old Name")
    expect(first.state.syncCount).toBe(syncsBefore)
    await page.close()
  })

  it("finds a login by attachment name and offers only a copy across vaults", async () => {
    first.reset({
      ciphers: [
        {
          ...siteLogin(first, "attached", "Attached login", "alex"),
          Attachments: [{ FileName: first.encrypt("invoice.pdf") }],
        },
      ],
    })
    second.reset({ ciphers: [] })
    await seedTwoVaults(
      extension,
      { server: first, name: "First Vault" },
      { server: second, name: "Second Vault" },
    )
    const popup = await extension.openExtensionPage("popup.html", {
      timeout: 5000,
    })
    try {
      await popup.getByPlaceholder("Search").fill(">attachments:invoice.pdf")
      await exactText(popup, "Attached login").click()
      await exactText(popup, "invoice.pdf").waitFor()
      await byRole(popup, "button", "More actions").click()
      await byRole(popup, "menuitem", "Transfer to another vault").click()
      await popup.getByText("Not transferred: Attachments.").waitFor()
      expect(
        await byRole(popup, "switch", "Remove original after transfer").count(),
      ).toBe(0)
      await byRole(popup, "button", "Copy to Second Vault").click()
      await expect.poll(() => second.state.ciphers.length).toBe(1)
      expect(first.state.ciphers[0]?.DeletedDate).toBeFalsy()
      expect(first.state.ciphers[0]?.Attachments).toHaveLength(1)
    } finally {
      await popup.close()
    }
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
    await byRole(popup, "button", "More actions").click()
    await byRole(popup, "menuitem", "Transfer to another vault").click()
    await byRole(popup, "switch", "Remove original after transfer").click()
    await byRole(popup, "button", "Move to Second Vault").click()
    await popup.getByText("Moved to Second Vault.").waitFor({ timeout: 10_000 })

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
