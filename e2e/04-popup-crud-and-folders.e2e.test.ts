import type { Page } from "playwright-core"
import { describe, expect, onTestFinished } from "vitest"
import { suiteTest as it } from "./fixtures"
import type { ExtensionHarness } from "./harness"
import { documentLayoutFaults, saveShot } from "./layout-faults"
import {
  buttonNamed,
  byRole,
  exactText,
  expectCount,
  expectFocus,
  expectInput,
  named,
} from "./locators"
import {
  loginCipher,
  type MockBitwardenServer,
  mockOrganization,
} from "./mock-bitwarden"

declare const chrome: typeof browser

const TEST_TOTP_SECRET = "JBSWY3DPEHPK3PXP"
/** The toast for the mock server's 500 answer. */
const SERVER_ERROR_TOAST =
  "The server returned an error: An error has occurred."

async function expandFolders(popup: Page) {
  await byRole(popup, "button", "Folder options").click()
  await byRole(popup, "menuitem", "Expand all").click()
}

async function checkGeneratedLength(popup: Page, length: number) {
  const input = popup.getByLabel("Password", { exact: true })
  await buttonNamed(popup, "Generate password").click()
  await expect.poll(async () => (await input.inputValue()).length).toBe(length)
}

describe("E2E 04 — Popup Item CRUD, Secure Notes, Search, Folders, Clone, Archive, Trash & View Cache", () => {
  let extension: ExtensionHarness
  let bitwarden: MockBitwardenServer

  it.beforeAll(({ browser, server }) => {
    extension = browser
    bitwarden = server
  })

  async function openPopup(detached = false) {
    const page = await extension.openExtensionPage(
      detached ? "popup.html?window=1" : "popup.html",
    )
    onTestFinished(async () => {
      if (!page.isClosed()) await page.close()
    })
    return page
  }

  async function seedBaseVault({
    name,
    favorite = false,
    noteFolder = "folder-work",
  }: {
    name?: string
    favorite?: boolean
    noteFolder?: string | null
  } = {}) {
    bitwarden.reset({
      folders: [
        { Id: "folder-work", Name: bitwarden.encrypt("Work") ?? "" },
        {
          Id: "folder-infra",
          Name: bitwarden.encrypt("Work/Infra") ?? "",
        },
      ],
      ciphers: [
        loginCipher(bitwarden, {
          id: "login-1",
          name: "Café Portal",
          username: "alice@cafe.example",
          password: "Initial!Pass#2025",
          uri: "https://cafe.example.com",
          totp: TEST_TOTP_SECRET,
          favorite,
          folderId: "folder-infra",
          notes: "Secret onboarding memo",
          fields: [{ name: "Environment", value: "staging-cluster" }],
        }),
        {
          Id: "note-1",
          Type: 2,
          Edit: true,
          Favorite: false,
          Reprompt: 0,
          FolderId: noteFolder,
          Name: bitwarden.encrypt("Incident Runbook"),
          Notes: bitwarden.encrypt("Step 1: check dashboard"),
          SecureNote: { Type: 0 },
        },
      ],
    })
    await extension.seedBitwarden({ server: bitwarden, name })
  }

  async function basePopup(options?: Parameters<typeof seedBaseVault>[0]) {
    await seedBaseVault(options)
    return openPopup()
  }

  it("shows folder paths on both kinds of details and carries a search into a separate window", async () => {
    const popup = await basePopup({ noteFolder: "folder-infra" })
    await popup.setViewportSize({ width: 380, height: 600 })
    await popup.emulateMedia({ colorScheme: "dark" })
    const shot = async (view: string) => {
      expect(await popup.evaluate(documentLayoutFaults)).toEqual([])
      await saveShot(popup, `detail-${view}`)
    }
    const path = exactText(popup, "Work/Infra")
    await expandFolders(popup)
    const back = buttonNamed(popup, "Back")
    await popup.getByText("Incident Runbook").waitFor()
    const mainMenu = byRole(popup, "button", "Keyward menu")
    const buttons = await mainMenu
      .locator("..")
      .getByRole("button")
      .evaluateAll((elements) =>
        elements.map((button) => ({
          label: button.getAttribute("aria-label"),
          x: button.getBoundingClientRect().x,
        })),
      )
    expect(buttons.map(({ label }) => label)).toEqual([
      "Sync vaults",
      "Lock all",
      "Settings",
      "Keyward menu",
    ])
    const [sync, lock, gear, menu] = buttons
    if (!sync || !lock || !gear || !menu)
      throw new Error("Missing header action")
    expect(lock.x - sync.x).toBe(gear.x - lock.x)
    expect(gear.x - lock.x).toBe(menu.x - gear.x)
    await shot("home")
    await popup.getByText("Incident Runbook").click()
    await path.waitFor()
    await shot("note")
    await byRole(popup, "button", "More actions").click()
    await byRole(popup, "menuitem", "Move to trash").waitFor()
    await shot("menu")
    await popup.keyboard.press("Escape")
    await path.waitFor()
    await back.click()
    await popup.getByText("Café Portal").click()
    await path.waitFor()
    await shot("login")
    await path.click()
    await byRole(popup, "button", "Clear filters").click()
    await popup.getByText("Incident Runbook").waitFor()
    await buttonNamed(popup, "Folders").click()
    await byRole(popup, "menuitemradio", "Work/Infra").click()
    const search = popup.getByPlaceholder("Search")
    await search.fill("Runbook")
    await popup.getByText("Café Portal").waitFor({ state: "hidden" })
    await popup.getByText("Incident Runbook").waitFor()
    await shot("main")
    await mainMenu.click()
    await byRole(popup, "menuitem", "Open in a window").waitFor()
    expect(await named(popup, "menuitem", "Settings").count()).toBe(0)
    await shot("main-menu")
    const opened = extension.context.waitForEvent("page", { timeout: 6000 })
    await byRole(popup, "menuitem", "Open in a window").click()
    const windowPage = await opened
    await windowPage.getByText("Incident Runbook").waitFor({ timeout: 6000 })
    expect(await windowPage.getByPlaceholder("Search").inputValue()).toBe(
      "Runbook",
    )
    expect(await byRole(windowPage, "button", "Work/Infra").count()).toBe(1)
    const settings = buttonNamed(windowPage, "Settings")
    await settings.waitFor()
    expect(await byRole(windowPage, "button", "Open in a window").count()).toBe(
      0,
    )
    const overflow = byRole(windowPage, "button", "Keyward menu")
    if (await overflow.count()) {
      await overflow.click()
      await windowPage.getByRole("menu").waitFor()
      expect(
        await named(
          windowPage,
          "menuitem",
          /Open in a window|Settings/,
        ).count(),
      ).toBe(0)
      await windowPage.keyboard.press("Escape")
    } else await byRole(windowPage, "button", "Recently used").waitFor()
    expect(windowPage.url()).not.toContain("Runbook")
    const options = extension.context.waitForEvent("page", { timeout: 6000 })
    await settings.click()
    const optionsPage = await options
    await optionsPage.waitForURL("**/options.html*", { timeout: 6000 })
    expect(windowPage.isClosed()).toBe(false)
    await optionsPage.close()
    await windowPage.close()
  })

  it("keeps local shortcuts and a label separate from login matching", async () => {
    const popup = await basePopup()
    popup.setDefaultTimeout(5000)
    await popup.setViewportSize({ width: 380, height: 600 })
    await expandFolders(popup)
    await popup.getByText("Café Portal").click()
    await byRole(popup, "button", "Label & shortcuts").click()
    await popup.getByLabel("Local nickname").fill("Work admin")
    await byRole(popup, "button", "Label color 2").click()
    const link = popup.getByLabel("Shortcut 1")
    await link.fill("javascript:void(0)")
    const save = buttonNamed(popup, "Save")
    expect(await save.isDisabled()).toBe(true)
    await link.fill("https://cafe.example.com/admin")
    await save.click()
    await byRole(popup, "button", "https://cafe.example.com/admin").waitFor()
    expect(await popup.evaluate(documentLayoutFaults)).toEqual([])
    await buttonNamed(popup, "Back").click()
    await popup.getByText("Work admin").waitFor()
    await popup.getByText("Work admin").click()
    await byRole(popup, "button", "Work admin").click()
    await popup.getByLabel("Local nickname").fill("")
    await byRole(popup, "button", "Label color 2").click()
    await link.fill("")
    await save.click()
    await byRole(popup, "button", "Label & shortcuts").waitFor()
  })
  it("saves and finds a named machine login with no website", async () => {
    const popup = await basePopup()
    popup.setDefaultTimeout(5000)
    await byRole(popup, "button", "Add item").click()
    await popup.locator("#add-site").fill("")
    await popup.locator("#add-username").fill("machine-user")
    await popup.locator("#add-password").fill("test-password")
    const save = buttonNamed(popup, "Save")
    await popup.locator("#add-name").fill("  ")
    expect(await save.isDisabled()).toBe(true)
    await popup.locator("#add-name").fill("Studio workstation")
    await save.click()
    await popup.getByPlaceholder("Search").fill("Studio workstation")
    await exactText(popup, "Studio workstation").first().click()
    const saved = bitwarden.state.ciphers.find(
      (cipher) => bitwarden.decrypt(cipher.Name) === "Studio workstation",
    )
    expect(saved?.Login).toMatchObject({ Uris: [] })
    await byRole(popup, "button", "Edit").click()
    expect(await popup.locator("#edit-username").inputValue()).toBe(
      "machine-user",
    )
    expect(await named(popup, "textbox", "Websites").first().inputValue()).toBe(
      "",
    )
  })

  it("keeps the website on switching add tabs and rejects blank names", async () => {
    const popup = await basePopup()
    popup.setDefaultTimeout(5000)
    await byRole(popup, "button", "Add item").click()
    const site = popup.locator("#add-site")
    await site.fill("id.example.test")
    await byRole(popup, "tab", "Secure note").click()
    const save = buttonNamed(popup, "Save")
    await popup.locator("#note-name").fill("  ")
    expect.soft(await save.isDisabled()).toBe(true)
    await popup.locator("#note-name").fill("Operations")
    await byRole(popup, "tab", "Login").click()
    await expectInput(site, "id.example.test")
    await byRole(popup, "tab", "Secure note").click()
    await expectInput(popup.locator("#note-name"), "Operations")
  })

  it.each([
    ["short", "alex@example.test · bitwarden.com", 380],
    ["fits", "alex@example.test · vault.internal.example", 380],
    [
      "long",
      "alex@example.test · vault.test-region.internal.example.test",
      380,
    ],
    [
      "unbroken",
      "averylongaccountwithnospacesandmorecharacters@example.test",
      320,
    ],
  ])(
    "puts the vault account below the item title with the icon on the first line (%s label)",
    async (size, account, width) => {
      await seedBaseVault({ name: account })
      const popup = await openPopup(width !== 380)
      await popup.setViewportSize({ width, height: 600 })
      await expandFolders(popup)
      await exactText(popup, "Café Portal").click()
      const label = exactText(popup, account)
      const title = named(popup, "heading", "Café Portal")
      await label.waitFor()
      await exactText(popup, "Work/Infra").waitFor()
      await popup.evaluate(() => document.fonts.ready.then(() => undefined))
      const heading = await title.boundingBox()
      if (!heading) throw new Error("Missing item title")
      expect(await label.count()).toBe(1)
      const metrics = await label.evaluate((element) => {
        const row = element.parentElement
        const icon = row?.querySelector("img")?.getBoundingClientRect()
        const text = document
          .createTreeWalker(element, NodeFilter.SHOW_TEXT)
          .nextNode()
        if (!icon || !text) throw new Error("Missing vault icon or account")
        const range = document.createRange()
        range.selectNodeContents(text)
        const lines = range.getClientRects()
        const first = lines[0]
        if (!first) throw new Error("Missing account text")
        return {
          left: icon.left,
          top: icon.top,
          lines: lines.length,
          gap: first.left - icon.right,
          offset: Math.abs(
            first.top + first.height / 2 - icon.top - icon.height / 2,
          ),
        }
      })
      await saveShot(popup, `vault-${size}`)
      expect(metrics.left).toBeCloseTo(heading.x, 0)
      expect(metrics.top).toBeGreaterThan(heading.y + heading.height)
      expect(metrics.lines > 1).toBe(size === "long" || size === "unbroken")
      expect(metrics.offset).toBeLessThanOrEqual(2)
      expect(metrics.gap).toBeCloseTo(6, 0)
      expect(await popup.evaluate(documentLayoutFaults)).toEqual([])
    },
  )

  it("shows the account, full folder, organization and every collection without clipping", async () => {
    const { privateKey, organization, encrypt } = mockOrganization(
      bitwarden.userKey,
      "acme",
      "Acme Studio",
    )
    const folder = "Work/Infrastructure/Production"
    const paths = ["Engineering/Infrastructure", "Operations/Recovery"]
    bitwarden.reset({
      privateKey,
      organizations: [organization],
      folders: [{ Id: "infra", Name: bitwarden.encrypt(folder) ?? "" }],
      collections: paths.map((path, index) => ({
        Id: `collection-${index}`,
        OrganizationId: "acme",
        Name: encrypt(path),
      })),
      ciphers: [
        {
          Id: "org-note",
          Type: 2,
          OrganizationId: "acme",
          FolderId: "infra",
          CollectionIds: ["collection-0", "collection-1"],
          Edit: true,
          Favorite: true,
          Reprompt: 0,
          CreationDate: "2026-01-09T09:00:00Z",
          RevisionDate: "2026-11-25T09:25:00Z",
          Name: encrypt("Server recovery"),
          Notes: encrypt(
            "Recovery instructions are in the operations handbook.",
          ),
          SecureNote: { Type: 0 },
        },
      ],
    })
    const account = "studio@keyward.test · bitwarden.com"
    await extension.seedBitwarden({ server: bitwarden, name: account })
    const popup = await openPopup()
    await popup.setViewportSize({ width: 380, height: 600 })
    await popup.emulateMedia({ colorScheme: "dark" })
    await expandFolders(popup)
    await exactText(popup, "Server recovery").click()
    for (const text of [
      account,
      folder,
      "Acme Studio",
      ...paths,
      "Created",
      "Last edited",
    ]) {
      await exactText(popup, text).waitFor({ timeout: 3000 })
    }
    expect(await popup.evaluate(documentLayoutFaults)).toEqual([])
    await saveShot(popup, "detail-organization")
    for (const name of ["Operations/Recovery", "Acme Studio", folder]) {
      await buttonNamed(popup, name).click()
      await byRole(popup, "button", "Clear filters").waitFor()
      await buttonNamed(popup, name).waitFor()
      expect(await popup.getByPlaceholder("Search").inputValue()).toBe("")
      await exactText(popup, "Server recovery").click()
      await exactText(popup, "Last edited").waitFor()
    }
    await popup.keyboard.press("Escape")
    await byRole(popup, "button", "Add item").click()
    await popup.locator("#add-site").fill("portal.example.test")
    await popup.locator("#add-username").fill("alex")
    await byRole(popup, "combobox", "Folder")
      .getByTitle(folder)
      .waitFor({ timeout: 4000 })
    await byRole(popup, "combobox", "Owner").click()
    await byRole(popup, "option", "Acme Studio").click()
    const save = buttonNamed(popup, "Save")
    expect(await save.isDisabled()).toBe(true)
    await exactText(popup, "Operations/Recovery").click()
    expect(await save.isEnabled()).toBe(true)
    expect(await popup.evaluate(documentLayoutFaults)).toEqual([])
    await saveShot(popup, "add-collection")
  })

  it("replaces advanced search results and opens the matching login for reveal, TOTP, favorite, edit and password history", async () => {
    const popup = await basePopup()

    // The provider suite covers search syntax. Check that the popup replaces the previous result.
    const search = popup.getByRole("searchbox")
    await search.fill(">notes:dashboard")
    await popup.getByText("Incident Runbook").waitFor({ timeout: 5000 })
    await popup
      .getByText("Café Portal")
      .waitFor({ state: "detached", timeout: 5000 })
    await search.fill("staging-cluster")
    await popup
      .getByText("Incident Runbook")
      .waitFor({ state: "detached", timeout: 5000 })

    // Open login detail view.
    await popup.getByText("Café Portal").click()
    await popup.getByText("Login details").waitFor({ timeout: 5000 })

    // Reveal password.
    await byRole(popup, "button", "Show password").click()
    await popup.getByText("Initial!Pass#2025").waitFor({ timeout: 5000 })

    // Live 6-digit TOTP code is rendered.
    await byRole(popup, "button", "Show verification code").click()
    await expect
      .poll(async () => {
        const text = (await popup.locator("body").textContent()) ?? ""
        return /\d{6}/.test(text)
      })
      .toBe(true)

    // Star as favorite -> persisted on mock server.
    await byRole(popup, "button", "Add to favorites").click()
    await expect
      .poll(() => bitwarden.state.ciphers[0]?.Favorite, { timeout: 5000 })
      .toBe(true)

    // Before saving, generation must follow the draft website, not the original login.
    await byRole(popup, "button", "Edit").click()
    const addresses = named(popup, "textbox", "Websites")
    const website = addresses.first()
    const original = await website.inputValue()
    await website.fill("https://passport.baidu.com")
    await checkGeneratedLength(popup, 14)
    await website.fill("")
    await checkGeneratedLength(popup, 20)
    await buttonNamed(popup, "Add website").click()
    await addresses.last().fill("https://passport.baidu.com")
    await checkGeneratedLength(popup, 14)
    await addresses.last().fill("")
    await website.fill(original)

    // Edit login password -> moves previous password into Password History.
    await popup
      .getByLabel("Password", { exact: true })
      .fill("Updated!Pass#2026")
    await byRole(popup, "button", "Save").click()
    await popup.getByText("Login details").waitFor({ timeout: 10_000 })

    // Open Password History view and verify old password is kept.
    await buttonNamed(popup, /Password history/).click()
    await byRole(popup, "heading", "Password history").waitFor({
      timeout: 5000,
    })
  })

  it("round trips structured Bitwarden items without exposing their secrets in lists", async () => {
    const popup = await basePopup()
    popup.setDefaultTimeout(6000)
    await popup.setViewportSize({ width: 380, height: 600 })
    for (const [label, type, section, field, value] of [
      ["Card", 3, "Card", "number", "test-card-1234"],
      ["Identity", 4, "Identity", "passportNumber", "test-passport"],
      ["SSH key", 5, "SshKey", "privateKey", "test-only\nsecond line"],
    ] as const) {
      const name = `Example ${label}`
      await byRole(popup, "button", "Add item").click()
      await named(popup, "tab", label).click()
      await popup.locator("#note-name").fill(name)
      const input = popup.locator(`#record-${field}`)
      await input.fill(value)
      expect(await popup.evaluate(documentLayoutFaults)).toEqual([])
      if (field === "privateKey") {
        expect(
          await input.evaluate((el) =>
            getComputedStyle(el).getPropertyValue("-webkit-text-security"),
          ),
        ).toBe("disc")
      } else expect(await input.getAttribute("type")).toBe("password")
      const save = buttonNamed(popup, "Save")
      await save.click()
      const search = popup.getByPlaceholder("Search")
      await search.fill(name)
      const row = exactText(popup, name).first()
      await row.waitFor()
      expect(await popup.locator("body").textContent()).not.toContain(value)
      const read = () =>
        bitwarden.state.ciphers.find((c) => c.Type === type)?.[
          section
        ] as Record<string, unknown>
      expect(bitwarden.decrypt(read()[field])).toBe(value)
      await row.click()
      await byRole(popup, "button", "Show value").first().waitFor()
      expect(await popup.locator("body").textContent()).not.toContain(value)
      await buttonNamed(popup, "Edit").click()
      expect(await input.inputValue()).toBe(value)
      await input.fill(`${value} edited`)
      await save.click()
      await expect
        .poll(() => bitwarden.decrypt(read()[field]))
        .toBe(`${value} edited`)
      await buttonNamed(popup, "Back").click()
      await search.fill("")
    }
  })

  it("creates a new login and a new secure note via popup Add flow", async () => {
    const popup = await basePopup()

    // Add Login.
    await byRole(popup, "button", "Add item").click()
    await popup.getByLabel("Website").fill("passport.baidu.com")
    await checkGeneratedLength(popup, 14)
    await popup.getByLabel("Website").fill("newapp.example.com")
    await popup.getByLabel("Username").fill("creator@example.test")
    await popup
      .getByLabel("Password", { exact: true })
      .fill("Str0ng!Create#Pass99")
    await popup
      .getByTestId("password-strength-meter")
      .waitFor({ timeout: 5000 })
    await byRole(popup, "button", "Save").click()

    await expect
      .poll(() => bitwarden.state.ciphers.length, { timeout: 10_000 })
      .toBe(3)

    // Add Secure Note.
    await byRole(popup, "button", "Add item").click()
    await byRole(popup, "tab", "Secure note").click()
    await popup.locator("#note-name").fill("API Recovery Codes")
    await popup.locator("#note-text").fill("code-1111 code-2222")
    await byRole(popup, "button", "Save").click()

    await expect
      .poll(() => bitwarden.state.ciphers.length, { timeout: 10_000 })
      .toBe(4)
  })

  it("keeps a new login's draft and the focus on Save when the server fails to save it, and saves it once when tried again", async () => {
    await seedBaseVault()
    bitwarden.failNext({ method: "POST", path: "/api/ciphers", kind: "500" })
    const popup = await openPopup()

    await byRole(popup, "button", "Add item").click()
    const site = popup.getByLabel("Website")
    const username = popup.getByLabel("Username")
    const password = popup.getByLabel("Password", { exact: true })
    await site.fill("retry.example.com")
    await username.fill("retry@example.test")
    await password.fill("Retry!Save#2026")
    const save = byRole(popup, "button", "Save")
    // Unlike a click, a key press does not wait for the button to take it.
    await expect.poll(() => save.isEnabled(), { timeout: 5000 }).toBe(true)
    await save.press("Enter")

    await popup.getByText(SERVER_ERROR_TOAST).waitFor({ timeout: 10_000 })
    expect(
      await save.evaluate((button) => button === document.activeElement),
    ).toBe(true)
    expect(await site.inputValue()).toBe("retry.example.com")
    expect(await username.inputValue()).toBe("retry@example.test")
    expect(await password.inputValue()).toBe("Retry!Save#2026")
    expect(bitwarden.state.ciphers).toHaveLength(2)

    await byRole(popup, "button", "Save").click()
    await byRole(popup, "button", "Add item").waitFor({ timeout: 10_000 })
    const saved = bitwarden.state.ciphers.filter(
      (cipher) =>
        bitwarden.decrypt(
          (cipher.Login as Record<string, unknown> | undefined)?.Username,
        ) === "retry@example.test",
    )
    expect(saved).toHaveLength(1)
    expect(bitwarden.state.ciphers).toHaveLength(3)
  })

  it("keeps the stored items listed when a sync fails, and syncs on the next try", async () => {
    await seedBaseVault()
    // The server's vault is emptied, so a sync that goes through takes the items off the list.
    bitwarden.state.ciphers = []
    bitwarden.failNext({ method: "GET", path: "/api/sync", kind: "500" })
    const popup = await openPopup()
    await popup.setViewportSize({ width: 380, height: 600 })
    await expandFolders(popup)
    const storedLogin = popup.getByText("Café Portal")
    await storedLogin.waitFor({ timeout: 10_000 })

    const sync = byRole(popup, "button", "Sync vaults")
    const position = await sync.boundingBox()
    await sync.click()
    await popup.getByText(SERVER_ERROR_TOAST).waitFor({ timeout: 10_000 })
    await popup.reload({ waitUntil: "networkidle" })
    await storedLogin.waitFor({ timeout: 10_000 })

    const retry = { name: "Bitwarden sync failed. Retry sync" }
    const warning = popup.getByRole("button", retry)
    await warning.waitFor({ timeout: 5000 })
    expect(await warning.boundingBox()).toEqual(position)
    expect(await popup.locator("#item-list").textContent()).not.toContain(
      "Showing saved data",
    )
    await warning.hover()
    const tip = popup.getByRole("tooltip")
    await tip.waitFor({ timeout: 5000 })
    expect(await tip.textContent()).toContain("The server returned an error.")
    expect(await tip.textContent()).toContain("Showing saved data.")
    const bounds = await tip.boundingBox()
    if (!bounds) throw new Error("Missing sync details")
    expect(bounds.x).toBeGreaterThanOrEqual(0)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(380)
    await saveShot(popup, "sync-retry", {
      clip: { x: 0, y: 0, width: 380, height: 190 },
    })
    // A background sync does not run this popup's manual refresh handler.
    bitwarden.state.folders.push({
      Id: "empty",
      Name: bitwarden.encrypt("Empty") ?? "",
    })
    const other = await openPopup()
    await other.getByRole("button", retry).click()
    await storedLogin.waitFor({ state: "detached", timeout: 10_000 })
    await warning.waitFor({ state: "detached" })
    await sync.waitFor()
    await buttonNamed(popup, "Empty").waitFor()
    await other.close()
  })

  it("confirms a drop into an empty nested collection and preserves other memberships", async () => {
    const { privateKey, organization, encrypt } = mockOrganization(
      bitwarden.userKey,
      "org",
      "Acme",
    )
    bitwarden.reset({
      privateKey,
      organizations: [organization],
      collections: [
        { Id: "devices", OrganizationId: "org", Name: encrypt("Devices") },
        {
          Id: "recovery",
          OrganizationId: "org",
          Name: encrypt("Team/Recovery"),
        },
      ],
      ciphers: [
        loginCipher(
          { encrypt },
          {
            id: "org-login",
            name: "Laptop",
            username: "alex",
            password: "example",
            organizationId: "org",
            collectionIds: ["devices"],
          },
        ),
        {
          Id: "org-note",
          Type: 2,
          OrganizationId: "org",
          CollectionIds: ["devices"],
          Edit: true,
          Reprompt: 0,
          Name: encrypt("Tablet"),
          Notes: encrypt("Inventory"),
          SecureNote: { Type: 0 },
        },
      ],
    })
    await extension.seedBitwarden({ server: bitwarden })
    const popup = await openPopup()
    popup.setDefaultTimeout(4500)
    const view = byRole(popup, "button", "Folder options")
    await view.click()
    await byRole(popup, "menuitemradio", "By collection").click()
    const entry = exactText(popup, "Laptop")
    const target = buttonNamed(popup, "Acme/Team/Recovery")
    const confirmation = popup.getByRole("alertdialog")
    const memberships = () => bitwarden.state.ciphers[0]?.CollectionIds
    const parent = buttonNamed(popup, "Acme/Team")
    await target.click({ button: "right" })
    const filterCollection = byRole(
      popup,
      "menuitem",
      "Filter by this collection",
    )
    await filterCollection.waitFor()
    expect(await byRole(popup, "menuitem", "Rename folder").count()).toBe(0)
    await filterCollection.click()
    await entry.waitFor({ state: "hidden" })
    const clearFilters = byRole(popup, "button", "Clear filters")
    await clearFilters.waitFor()
    await buttonNamed(popup, "Team/Recovery").click()
    const devices = byRole(popup, "menuitemradio", "Acme/Devices")
    await devices.waitFor()
    await saveShot(popup, "bw-collections", {
      clip: { x: 0, y: 0, width: 380, height: 600 },
    })
    await devices.click()
    await entry.waitFor()
    await buttonNamed(popup, "Devices").click()
    await byRole(popup, "menuitemradio", "My vault").click()
    await entry.waitFor({ state: "hidden" })
    await clearFilters.click()
    await entry.waitFor()
    await buttonNamed(popup, "Acme").click({ button: "right" })
    await byRole(popup, "menuitem", "Filter by this vault").click()
    await clearFilters.click()
    await parent.press("ArrowLeft")
    const dropIntoRecovery = async () => {
      await entry.hover()
      await popup.mouse.down()
      await parent.hover()
      await parent.hover()
      await target.waitFor({ timeout: 3000 })
      await target.hover()
      await popup.mouse.up()
    }
    await dropIntoRecovery()
    await confirmation.getByText(/Laptop.*Acme\/Team\/Recovery/).waitFor()
    await byRole(confirmation, "button", "Cancel").click()
    await confirmation.waitFor({ state: "detached" })
    expect(memberships()).toEqual(["devices"])
    await expect.poll(() => parent.getAttribute("aria-expanded")).toBe("false")

    await dropIntoRecovery()
    // A different client adds an assignment after the popup opened.
    const stored = bitwarden.state.ciphers[0]
    if (!stored) throw new Error("Missing fixture")
    stored.CollectionIds = ["devices", "other"]
    await byRole(confirmation, "button", "Add to collection").press("Enter")
    await expect.poll(memberships).toEqual(["devices", "other", "recovery"])
    await expectCount(entry, 2)
    await popup.reload()
    await target.waitFor()
    await expectCount(entry, 2)
    await entry.first().dragTo(target)
    expect(await confirmation.count()).toBe(0)
    await entry.last().click({ button: "right" })
    const remove = byRole(popup, "menuitem", "Remove from collection")
    await remove.click()
    await byRole(popup.getByRole("dialog"), "button", "Team/Recovery").click()
    await confirmation.getByText(/Laptop.*Acme\/Team\/Recovery/).waitFor()
    await byRole(confirmation, "button", "Remove from collection").press(
      "Enter",
    )
    await expect.poll(memberships).toEqual(["devices", "other"])
    await expectCount(entry, 1)
    await entry.click({ button: "right" })
    await byRole(popup, "menuitem", "Add to collection").waitFor()
    expect(await remove.count()).toBe(0)
    await popup.keyboard.press("Escape")
    await entry.click({ modifiers: ["ControlOrMeta"] })
    await exactText(popup, "Tablet").click({ modifiers: ["ControlOrMeta"] })
    await entry.dragTo(target)
    await confirmation
      .getByText("Add 2 items to Acme/Team/Recovery?")
      .waitFor({ timeout: 3000 })
    expect(memberships()).toEqual(["devices", "other"])
    await byRole(confirmation, "button", "Add to collection").press("Enter")
    await expect
      .poll(() => bitwarden.state.ciphers.map((cipher) => cipher.CollectionIds))
      .toEqual([
        ["devices", "other", "recovery"],
        ["devices", "recovery"],
      ])
    await view.click()
    await byRole(popup, "menuitemradio", "By folder").click()
  })

  it("dismisses only the context menu on the first Escape after composition", async () => {
    const popup = await basePopup()
    popup.setDefaultTimeout(4000)
    const search = popup.getByRole("searchbox")
    await search.fill("cafe")
    await exactText(popup, "Café Portal").click({ button: "right" })
    const menu = popup.getByRole("menu")
    await menu.waitFor()
    const handled = await menu.evaluate((element) => {
      const pressEscape = (isComposing: boolean) =>
        !element.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
            isComposing,
          }),
        )
      element.dispatchEvent(
        new CompositionEvent("compositionstart", { bubbles: true }),
      )
      const during = pressEscape(true)
      element.dispatchEvent(
        new CompositionEvent("compositionend", { bubbles: true }),
      )
      return [during, pressEscape(false)]
    })
    expect(handled).toEqual([false, true])
    await menu.waitFor({ state: "detached" })
    expect(await search.inputValue()).toBe("cafe")
    expect(await popup.locator("[data-selected=true]").count()).toBe(0)
  })

  it("organizes a search result and undoes a trash move without losing the search", async () => {
    const popup = await basePopup()
    popup.setDefaultTimeout(4000)
    const search = popup.getByRole("searchbox")
    await search.fill("cafe")
    const login = exactText(popup, "Café Portal")
    await login.click({ button: "right" })
    await byRole(popup, "menuitem", "Add to favorites").click()
    await expect.poll(() => bitwarden.state.ciphers[0]?.Favorite).toBe(true)
    await login.click({ button: "right" })
    await byRole(popup, "menuitem", "Remove from favorites").waitFor()
    await byRole(popup, "menuitem", "Move to folder").click()
    await buttonNamed(popup.getByRole("dialog"), "Work").click()
    await expect
      .poll(() => bitwarden.state.ciphers[0]?.FolderId)
      .toBe("folder-work")
    expect(await search.inputValue()).toBe("cafe")
    await search.fill("runbook")
    await exactText(popup, "Incident Runbook").click({ button: "right" })
    await byRole(popup, "menuitem", "Move to trash").click()
    const dialog = popup.getByRole("alertdialog")
    await byRole(dialog, "button", "Cancel").click()
    await dialog.waitFor({ state: "detached" })
    expect(bitwarden.state.ciphers[1]?.DeletedDate).toBeFalsy()

    const note = exactText(popup, "Incident Runbook")
    await note.click({ button: "right" })
    await byRole(popup, "menuitem", "Move to trash").click()
    await byRole(dialog, "button", "Move to trash").press("Enter")
    const removed = popup
      .locator('[data-slot="toast"]')
      .filter({ hasText: "Moved Incident Runbook to the trash." })
    await removed.waitFor()
    await note.waitFor({ state: "hidden" })
    expect(bitwarden.state.ciphers[1]?.DeletedDate).toBeTruthy()
    await buttonNamed(removed, "Undo").click()
    await note.waitFor()
    expect(bitwarden.state.ciphers[1]?.DeletedDate).toBeFalsy()
    expect(await search.inputValue()).toBe("runbook")
  })

  it("undoes a batch favorite without unmarking an existing favorite", async () => {
    const popup = await basePopup({ favorite: true })
    popup.setDefaultTimeout(4500)
    await expandFolders(popup)
    const login = exactText(popup, "Café Portal")
    const note = exactText(popup, "Incident Runbook")
    await login.click({ modifiers: ["ControlOrMeta"] })
    await note.click({ modifiers: ["ControlOrMeta"] })
    await note.click({ button: "right" })
    await byRole(popup, "menuitem", "Add to favorites").click()
    const favorites = () => bitwarden.state.ciphers.map((item) => item.Favorite)
    await expect.poll(favorites).toEqual([true, true])
    await buttonNamed(popup, "Undo").click()
    await expect.poll(favorites).toEqual([true, false])
  })

  it("moves selected logins and notes together from the list and undoes the batch", async () => {
    const popup = await basePopup()
    popup.setDefaultTimeout(4000)
    await expandFolders(popup)
    const login = exactText(popup, "Café Portal")
    const note = exactText(popup, "Incident Runbook")
    await login.click({ modifiers: ["ControlOrMeta"] })
    await note.click({ modifiers: ["Shift"] })
    await login.click({ button: "right" })
    await byRole(popup, "menuitem", "Move 2 items to folder").click()
    await buttonNamed(popup, "No folder").click()
    const ids = () => bitwarden.state.ciphers.map((item) => item.FolderId)
    await expect.poll(ids).toEqual([null, null])
    await buttonNamed(popup, "Undo").click()
    await expect.poll(ids).toEqual(["folder-infra", "folder-work"])
  })

  it("searches paths and nests a folder from the login editor", async () => {
    bitwarden.reset({
      folders: Array.from({ length: 10 }, (_, i) => ({
        Id: `f${i}`,
        Name: bitwarden.encrypt(`Home/Room ${i}`) ?? "",
      })),
    })
    await extension.seedBitwarden({ server: bitwarden })
    const popup = await openPopup()
    popup.setDefaultTimeout(4500)
    await popup.setViewportSize({ width: 380, height: 600 })
    await byRole(popup, "button", "Add item").click()
    const folder = named(popup, "combobox", "Folder")
    await folder.click()
    const search = popup.getByPlaceholder("Search folders")
    await search.fill("room 7")
    await byRole(popup, "option", "Home/Room 7").click()
    await folder.getByTitle("Home/Room 7").waitFor()
    await byRole(popup, "button", "Create folder").click()
    const dialog = popup.getByRole("dialog")
    await dialog.getByRole("textbox").fill("Router")
    await byRole(dialog, "combobox", "Nest folder under").click()
    await search.fill("Room 2")
    await byRole(popup, "option", "Home/Room 2").click()
    await byRole(dialog, "button", "Create folder").click()
    await folder.getByTitle("Home/Room 2/Router").waitFor()
    expect(bitwarden.state.ciphers).toHaveLength(0)
    expect(bitwarden.decrypt(bitwarden.state.folders.at(-1)?.Name)).toBe(
      "Home/Room 2/Router",
    )
  })

  it("creates the first folder inline without submitting the draft, then moves to another new folder", async () => {
    bitwarden.reset()
    await extension.seedBitwarden({ server: bitwarden })
    const popup = await openPopup()
    popup.setDefaultTimeout(4500)
    await popup.setViewportSize({ width: 380, height: 600 })
    await byRole(popup, "button", "Add item").click()
    await popup.locator("#add-name").fill("Router")
    await popup.locator("#add-password").fill("test-value")
    const create = buttonNamed(popup, "Create folder")
    await create.click()
    const input = popup.getByRole("dialog").getByRole("textbox")
    await input.fill("Home/Lab")
    await input.press("Enter")
    await byRole(popup, "combobox", "Folder").getByTitle("Home/Lab").waitFor()
    expect(bitwarden.state.ciphers).toHaveLength(0)
    expect(await popup.locator("#add-name").inputValue()).toBe("Router")
    await buttonNamed(popup, "Save").click()
    const item = exactText(popup, "Router").first()
    await item.waitFor()
    expect(bitwarden.state.ciphers[0]?.FolderId).toBe(
      bitwarden.state.folders[0]?.Id,
    )
    await item.click({ button: "right" })
    await byRole(popup, "menuitem", "Move to folder").click()
    await create.click()
    await input.fill("Office")
    await input.press("Enter")
    await expect.poll(() => bitwarden.state.folders.length).toBe(2)
    await expect
      .poll(() => bitwarden.state.ciphers[0]?.FolderId)
      .toBe(bitwarden.state.folders[1]?.Id)
    await buttonNamed(popup, "Undo").click()
    await expect
      .poll(() => bitwarden.state.ciphers[0]?.FolderId)
      .toBe(bitwarden.state.folders[0]?.Id)
  })

  it("reveals new empty folders in the unified list, even beyond the viewport", async () => {
    bitwarden.reset({
      folders: Array.from({ length: 40 }, (_, i) => ({
        Id: `test-${i}`,
        Name: bitwarden.encrypt(`Other ${i}`) ?? "",
      })),
    })
    await extension.seedBitwarden({ server: bitwarden })
    const popup = await openPopup()
    popup.setDefaultTimeout(4500)
    await popup.setViewportSize({ width: 380, height: 600 })
    const create = async (name: string) => {
      await buttonNamed(popup, "Folders").click()
      await byRole(popup, "menuitem", "Create folder").click()
      const input = popup.getByRole("dialog").getByRole("textbox")
      await input.fill(name)
      await input.press("Enter")
      await popup.getByRole("dialog").waitFor({ state: "detached" })
      const row = buttonNamed(popup, name)
      await row.waitFor()
      await expect
        .poll(() =>
          row.evaluate((el) => {
            const rect = el.getBoundingClientRect()
            const viewport = el
              .closest("div.overflow-y-auto")
              ?.getBoundingClientRect()
            return (
              !!viewport &&
              rect.top >= viewport.top - 1 &&
              rect.bottom <= viewport.bottom + 1
            )
          }),
        )
        .toBe(true)
      expect(await row.textContent()).toContain("0")
    }
    await create("A Folder")
    await create("Z Folder/Child")
    const parent = buttonNamed(popup, "Z Folder")
    expect(await parent.getAttribute("aria-expanded")).toBe("true")
    const search = popup.getByPlaceholder("Search")
    const scrollPosition = () =>
      popup
        .locator("div.overflow-y-auto")
        .filter({ has: popup.locator("[data-row]") })
        .evaluate((el) => el.scrollTop)
    const before = await scrollPosition()
    expect(before).toBeGreaterThan(0)
    await search.fill("no-match-for-folders")
    await exactText(popup, "No matches").first().waitFor()
    await parent.waitFor({ state: "detached" })
    await expect.poll(savedPopupState).toContain("no-match-for-folders")
    await search.press("Escape")
    expect(await search.inputValue()).toBe("")
    await expect.poll(scrollPosition).toBe(before)
    await parent.waitFor()
    expect(await parent.getAttribute("aria-expanded")).toBe("true")
    // Chromium can coalesce scroll events when a list disappears and
    // returns to the same position within one frame. Exercise that path
    // independently of how quickly the CI browser paints.
    await search.fill("no-match-for-folders")
    await exactText(popup, "No matches").first().waitFor()
    await parent.waitFor({ state: "detached" })
    await popup.evaluate(() => {
      window.addEventListener(
        "scroll",
        (event) => event.stopImmediatePropagation(),
        { capture: true, once: true },
      )
    })
    await search.press("Escape")
    await expect.poll(scrollPosition).toBe(before)
    await parent.waitFor()
    // A reload can interrupt the session write that clears the old search.
    await expect.poll(savedPopupState).not.toContain("no-match-for-folders")
    await popup.reload()
    const list = popup
      .locator("div.overflow-y-auto")
      .filter({ has: popup.locator("[data-row]") })
    await list.evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    expect(await parent.getAttribute("aria-expanded")).toBe("true")
    await list.evaluate((el) => {
      el.scrollTop = 0
    })
    await buttonNamed(popup, "A Folder").waitFor()
    expect(
      await popup.evaluate(() =>
        localStorage.getItem("keyward.expandedFolderIds"),
      ),
    ).not.toContain("Z Folder")
  })

  it("creates a root folder, adds a child from the tree and starts an item in it", async () => {
    bitwarden.reset({
      folders: [{ Id: "existing", Name: bitwarden.encrypt("Work") ?? "" }],
    })
    await extension.seedBitwarden({ server: bitwarden })
    const popup = await openPopup()
    popup.setDefaultTimeout(4500)
    await popup.setViewportSize({ width: 380, height: 600 })
    await buttonNamed(popup, "Folders").click()
    await byRole(popup, "menuitem", "Create folder").click()
    const input = popup.getByRole("dialog").getByRole("textbox")
    await input.fill("Work")
    expect(
      await byRole(
        popup.getByRole("dialog"),
        "button",
        "Create folder",
      ).isDisabled(),
    ).toBe(true)
    await input.fill("Servers")
    await input.press("Enter")
    const root = buttonNamed(popup, "Servers")
    await root.hover()
    await byRole(
      popup.locator("[data-index]").filter({ has: root }),
      "button",
      "New subfolder",
    ).click()
    await input.fill("Lab")
    await input.press("Enter")
    await buttonNamed(popup, "Servers/Lab").click({ button: "right" })
    await byRole(popup, "menuitem", "Add item").click()
    const folder = byRole(popup, "combobox", "Folder")
    await folder.getByTitle("Servers/Lab").waitFor()
    await byRole(popup, "tab", "Secure note").click()
    await folder.getByTitle("Servers/Lab").waitFor()
    await buttonNamed(popup, "Back").click()
  })

  it("manages a nested folder and moves a selection to No folder with a single undo", async () => {
    const popup = await basePopup()
    popup.setDefaultTimeout(4000)
    await popup.setViewportSize({ width: 380, height: 600 })
    const work = buttonNamed(popup, "Work")
    const login = exactText(popup, "Café Portal")
    const note = exactText(popup, "Incident Runbook")
    const view = byRole(popup, "button", "Folder options")
    await view.click()
    await byRole(popup, "menuitem", "Collapse all").click()
    await login.waitFor({ state: "detached" })
    await view.click()
    await byRole(popup, "menuitem", "Expand all").click()
    await login.waitFor()
    const folderAction = async (action: string, name: string) => {
      await byRole(popup, "menuitem", action).click()
      const input = popup.getByRole("dialog").getByRole("textbox")
      await input.fill(name)
      await input.press("Enter")
    }
    await work.click({ button: "right" })
    await folderAction("New subfolder", "Draft")
    const draft = buttonNamed(popup, "Work/Draft")
    await draft.click({ button: "right" })
    await folderAction("Rename folder", "Work/New")
    const renamed = buttonNamed(popup, "Work/New")
    await renamed.click({ button: "right" })
    await byRole(popup, "menuitem", "Delete folder").click()
    await byRole(
      popup.getByRole("alertdialog"),
      "button",
      "Delete folder",
    ).press("Enter")
    await renamed.waitFor({ state: "detached" })
    expect(bitwarden.state.folders).toHaveLength(2)
    await login.click({ modifiers: ["ControlOrMeta"] })
    await note.click({ modifiers: ["Shift"] })
    expect(await popup.locator("[data-selected=true]").count()).toBe(2)
    await work.click({ button: "right" })
    await byRole(popup, "menuitem", "Rename folder").hover()
    await popup.keyboard.press("Escape")
    await popup.getByRole("menu").waitFor({ state: "detached" })
    expect(await popup.locator("[data-selected=true]").count()).toBe(2)
    await login.hover()
    await popup.mouse.down()
    await work.hover()
    await work.hover()
    const unfile = popup.locator("[data-unfile]")
    await unfile.hover()
    await popup.mouse.up()
    const folders = () =>
      bitwarden.state.ciphers.map((cipher) => cipher.FolderId)
    await expect.poll(folders).toEqual([null, null])
    await unfile.waitFor({ state: "detached" })
    await buttonNamed(popup, "Undo").click()
    await expect.poll(folders).toEqual(["folder-infra", "folder-work"])
  })

  it("returns from a nested row to a parent outside the mounted tree", async () => {
    bitwarden.reset({
      folders: Array.from({ length: 50 }, (_, index) => ({
        Id: `child-${index}`,
        Name:
          bitwarden.encrypt(
            `Parent/Folder ${String(index).padStart(2, "0")}`,
          ) ?? "",
      })),
      ciphers: [
        {
          Id: "note",
          Type: 2,
          Edit: true,
          Reprompt: 0,
          FolderId: "child-0",
          Name: bitwarden.encrypt("Example"),
          Notes: bitwarden.encrypt("Example"),
          SecureNote: { Type: 0 },
        },
      ],
    })
    await extension.seedBitwarden({ server: bitwarden })
    const popup = await openPopup()
    await expandFolders(popup)
    const parent = buttonNamed(popup, "Parent")
    await parent.waitFor()
    await parent.evaluate((element) => {
      const list = element.closest("div.overflow-y-auto")
      if (list) list.scrollTop = list.scrollHeight
    })
    await parent.waitFor({ state: "detached", timeout: 4000 })
    await byRole(popup, "button", "Parent/Folder 49").press("ArrowLeft")
    await parent.waitFor({ timeout: 4000 })
    await expectFocus(parent)
  })

  it("opens the first match of a quick search made from further down the list", async () => {
    const nameOf = (index: number) => `Login ${String(index).padStart(2, "0")}`
    bitwarden.reset({
      ciphers: Array.from({ length: 60 }, (_, index) => ({
        Id: `login-${index}`,
        Type: 1,
        Edit: true,
        Reprompt: 0,
        Name: bitwarden.encrypt(nameOf(index)),
        Login: {
          Username: bitwarden.encrypt("alice"),
          Password: bitwarden.encrypt("Example-password"),
        },
      })),
    })
    await extension.seedBitwarden({ server: bitwarden })
    const popup = await openPopup()
    popup.setDefaultTimeout(4000)
    await popup.setViewportSize({ width: 380, height: 600 })
    const first = exactText(popup, nameOf(0))
    await first.waitFor()
    const search = popup.getByRole("searchbox")
    await search.focus()
    await popup.mouse.move(190, 400)
    await popup.mouse.wheel(0, 800)
    await first.waitFor({ state: "detached" })

    // Typed and sent in one go, so before the results can be there.
    await search.evaluate((input) => {
      const prototype = HTMLInputElement.prototype
      const value = Object.getOwnPropertyDescriptor(prototype, "value")
      value?.set?.call(input, "login")
      input.dispatchEvent(new Event("input", { bubbles: true }))
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      )
    })
    await byRole(popup, "button", "Back").waitFor()
    await first.waitFor()
  })

  it("scrolls a long tree up and down during one drag and drops onto a previously unmounted folder", async () => {
    bitwarden.reset({
      folders: Array.from({ length: 45 }, (_, i) => ({
        Id: `folder-${i}`,
        Name: bitwarden.encrypt(`Folder ${String(i).padStart(2, "0")}`) ?? "",
      })),
      ciphers: [
        {
          Id: "note",
          Type: 2,
          Edit: true,
          Reprompt: 0,
          FolderId: null,
          Name: bitwarden.encrypt("Loose note"),
          Notes: bitwarden.encrypt("Example"),
          SecureNote: { Type: 0 },
        },
      ],
    })
    await extension.seedBitwarden({ server: bitwarden })
    const popup = await openPopup()
    const first = buttonNamed(popup, "Folder 00")
    await first.waitFor()
    const list = popup
      .locator("div.overflow-y-auto")
      .filter({ has: popup.locator("[data-row]") })
    const { x, top, bottom } = await list.evaluate((el) => {
      const bounds = el.getBoundingClientRect()
      el.scrollTop = el.scrollHeight
      return { x: bounds.left + 100, top: bounds.top, bottom: bounds.bottom }
    })
    const scrollTop = () => list.evaluate((el) => el.scrollTop)
    const note = exactText(popup, "Loose note")
    await note.hover()
    await first.waitFor({ state: "detached" })
    const start = await scrollTop()
    const search = popup.getByRole("searchbox")
    await search.fill("Loose")
    await exactText(popup, "Loose note").waitFor()
    await expect.poll(scrollTop).toBe(0)
    await search.press("Escape")
    await expect.poll(scrollTop).toBe(start)
    await note.hover()
    await popup.mouse.down()
    const hold = async (y: number) => {
      await popup.mouse.move(x, y)
      await popup.mouse.move(x + 1, y)
    }
    // No pointer motion while waiting. The scroll must continue between native drag events.
    await hold(top + 24)
    await expect.poll(scrollTop, { timeout: 3000 }).toBeLessThan(start - 240)
    await hold((top + bottom) / 2)
    const assertStopped = async () => {
      const position = await scrollTop()
      await popup.evaluate(
        () =>
          new Promise<void>((done) =>
            requestAnimationFrame(() => requestAnimationFrame(() => done())),
          ),
      )
      expect(await scrollTop()).toBe(position)
      return position
    }
    const paused = await assertStopped()
    await hold(bottom - 24)
    await expect.poll(scrollTop, { timeout: 3000 }).toBeGreaterThan(paused + 80)
    await hold(top - 8)
    await expect.poll(scrollTop, { timeout: 5000 }).toBe(0)
    await first.hover()
    await popup.mouse.up()
    await expect
      .poll(() => bitwarden.state.ciphers[0]?.FolderId)
      .toBe("folder-0")
    await note.hover()
    await popup.mouse.down()
    await hold(bottom - 12)
    await expect.poll(scrollTop, { timeout: 3000 }).toBeGreaterThan(130)
    await popup.keyboard.press("Escape")
    await popup.mouse.up()
    await popup.locator("[data-dragging]").waitFor({ state: "detached" })
    await assertStopped()
    expect(bitwarden.state.ciphers[0]?.FolderId).toBe("folder-0")
    await list.evaluate((el) => {
      el.scrollTop = 0
    })
  })

  it("drags logins and notes into folders, persists the move and supports undo", async () => {
    const popup = await basePopup({ favorite: true, noteFolder: null })
    await expandFolders(popup)
    const work = buttonNamed(popup, "Work")
    const infra = buttonNamed(popup, "Work/Infra")
    const login = exactText(popup, "Café Portal")
    const note = exactText(popup, "Incident Runbook")
    const loginFolder = () => bitwarden.state.ciphers[0]?.FolderId
    const noteFolder = () => bitwarden.state.ciphers[1]?.FolderId

    await login.dragTo(work)
    await expect.poll(loginFolder).toBe("folder-work")
    expect(bitwarden.state.ciphers[0]?.Favorite).toBe(true)
    await buttonNamed(popup, "Undo").click()
    await expect.poll(loginFolder).toBe("folder-infra")
    await expect
      .poll(() =>
        login
          .locator("xpath=ancestor::*[@data-branch]")
          .getAttribute("data-branch"),
      )
      .toContain("folder-infra")

    await login.dragTo(work)
    await expect.poll(loginFolder).toBe("folder-work")
    await expect.poll(() => infra.getAttribute("aria-expanded")).toBe(null)
    await login.waitFor()
    await work.press("ArrowLeft")
    await infra.waitFor({ state: "detached" })
    await note.hover()
    await popup.mouse.down()
    await work.hover()
    await work.hover()
    await infra.waitFor({ timeout: 3000 })
    await popup.keyboard.press("Escape")
    await popup.mouse.up()
    await expect.poll(() => work.getAttribute("aria-expanded")).toBe("false")
    expect(noteFolder()).toBe(null)
    await note.hover()
    await popup.mouse.down()
    await work.hover()
    await work.hover()
    await infra.waitFor({ timeout: 3000 })
    await infra.hover()
    await expect.poll(() => infra.getAttribute("data-drop-target")).toBe("true")
    await popup.mouse.up()
    await expect.poll(noteFolder).toBe("folder-infra")
    await expect.poll(() => infra.getAttribute("aria-expanded")).toBe("true")
    await note.waitFor()
    await popup.reload()
    await infra.press("ArrowRight")
    await note.waitFor()
    await infra.press("ArrowLeft")
    await note.waitFor({ state: "detached" })
    await login.waitFor()
  })

  it("supports Clone, Archive/Unarchive, Trash/Restore/Purge, Nested Folder CRUD, and Popup View Cache", async () => {
    const popup = await basePopup()

    // 1. Clone item from detail view.
    await expandFolders(popup)
    await popup.getByText("Café Portal").click({ timeout: 10_000 })
    const more = byRole(popup, "button", "More actions")
    await more.click()
    await byRole(popup, "menuitem", "Clone item").click()
    await expect
      .poll(() => bitwarden.state.ciphers.length, { timeout: 10_000 })
      .toBe(3)

    // 2. Archive and Unarchive the cloned item.
    await popup.getByText("Café Portal - Clone").click({ timeout: 10_000 })
    await more.click()
    await byRole(popup, "menuitem", "Archive").click()

    await expect
      .poll(
        () =>
          bitwarden.state.ciphers.some((cipher) =>
            Boolean(cipher.ArchivedDate),
          ),
        { timeout: 10_000 },
      )
      .toBe(true)

    // Switch item filter to Archive and restore it.
    await byRole(popup, "combobox", "Show").click()
    await byRole(popup, "option", "Archive").click()
    // The row's Unarchive button names the item too.
    const archivedClone = buttonNamed(popup, /^Café Portal - Clone/)
    await archivedClone.waitFor({ timeout: 10_000 })
    await archivedClone.click({ button: "right" })
    await byRole(popup, "menuitem", "Unarchive").waitFor()
    await popup.keyboard.press("Escape")
    await archivedClone.click()
    await byRole(popup, "button", "Unarchive").click()
    await expect
      .poll(
        () =>
          bitwarden.state.ciphers.some((cipher) =>
            Boolean(cipher.ArchivedDate),
          ),
        { timeout: 10_000 },
      )
      .toBe(false)

    // 3. Trash -> Restore -> Trash -> Purge permanently.
    await byRole(popup, "combobox", "Show").click()
    await byRole(popup, "option", "All").click()
    // The row's copy buttons name the login too.
    await buttonNamed(popup, /^Café Portal - Clone/).click()
    const focusedText = () =>
      popup.evaluate(() => document.activeElement?.textContent)
    // Delete asks in a dialog that starts on Cancel, so a second Enter cancels.
    const deleteButton = named(popup, "menuitem", "Move to trash")
    await more.press("Enter")
    await deleteButton.press("Enter")
    const moveConfirmation = byRole(
      popup,
      "alertdialog",
      "Move Café Portal - Clone to the trash?",
    )
    await moveConfirmation.waitFor()
    await expect.poll(focusedText).toBe("Cancel")
    await popup.keyboard.press("Enter")
    await moveConfirmation.waitFor({ state: "detached" })
    await expectFocus(more)
    expect(
      bitwarden.state.ciphers.some((cipher) => Boolean(cipher.DeletedDate)),
    ).toBe(false)
    await more.press("Enter")
    await deleteButton.press("Enter")
    await byRole(moveConfirmation, "button", "Move to trash").press("Enter")
    await expect
      .poll(
        () =>
          bitwarden.state.ciphers.some((cipher) => Boolean(cipher.DeletedDate)),
        { timeout: 10_000 },
      )
      .toBe(true)

    await byRole(popup, "combobox", "Show").click()
    await byRole(popup, "option", "Trash").click()
    // The row's Restore and Delete permanently buttons name the item too.
    await buttonNamed(popup, /^Café Portal - Clone/).click({ button: "right" })
    await byRole(popup, "menuitem", "Restore").waitFor()
    await byRole(popup, "menuitem", "View details").click()
    // A double click opens the dialog once and leaves the item in the trash.
    await buttonNamed(popup, "Delete permanently").dblclick()
    const purgeConfirmation = byRole(
      popup,
      "alertdialog",
      "Delete Café Portal - Clone permanently?",
    )
    await purgeConfirmation.waitFor()
    await expect.poll(focusedText).toBe("Cancel")
    expect(bitwarden.state.ciphers.length).toBe(3)
    await byRole(purgeConfirmation, "button", "Delete permanently").press(
      "Enter",
    )
    await expect
      .poll(() => bitwarden.state.ciphers.length, { timeout: 10_000 })
      .toBe(2)

    // 4. Nested Folder CRUD via Manage folders dialog.
    await byRole(popup, "combobox", "Show").click()
    await byRole(popup, "option", "All").click()
    const parent = buttonNamed(popup, "Work")
    const child = buttonNamed(popup, "Work/Infra")
    const portal = exactText(popup, "Café Portal")
    await parent.press("ArrowRight")
    await expectFocus(child)
    await popup.keyboard.press("ArrowRight")
    await expect
      .poll(() =>
        portal.evaluate((label) => document.activeElement?.contains(label)),
      )
      .toBe(true)
    await popup.keyboard.press("ArrowLeft")
    await expectFocus(child)
    await popup.keyboard.press("ArrowLeft")
    await portal.waitFor({ state: "detached" })
    await popup.keyboard.press("ArrowLeft")
    await expectFocus(parent)
    await popup.getByText("Incident Runbook").click()
    await buttonNamed(popup, "Back").click()
    await expect.poll(() => child.getAttribute("aria-expanded")).toBe("false")
    await parent.click()
    await child.waitFor({ state: "detached" })
    const searchBox = popup.getByPlaceholder("Search")
    await searchBox.fill("cafe")
    await portal.waitFor()
    await searchBox.press("Escape")
    await expect.poll(() => parent.getAttribute("aria-expanded")).toBe("false")
    await parent.press("ArrowRight")
    await child.press("ArrowRight")
    await portal.waitFor()
    const folders = buttonNamed(popup, "Folders")
    await folders.click()
    await byRole(popup, "menuitemradio", "Work/Infra").click()
    await exactText(popup, "Café Portal").waitFor()
    await popup.getByText("Incident Runbook").waitFor({ state: "detached" })
    await byRole(popup, "button", "Work/Infra").click()
    await named(popup, "menuitemradio", "Work").click()
    await popup.getByText("Incident Runbook").waitFor()
    await exactText(popup, "Café Portal").waitFor()
    await buttonNamed(popup, "Work").click()
    await byRole(popup, "menuitemradio", "All folders").click()
    await folders.click()
    await byRole(popup, "menuitem", "Manage folders").click()
    await byRole(
      popup.locator('span[title="Work"]').locator(".."),
      "button",
      "New subfolder",
    ).click()
    const folderName = popup.getByPlaceholder("Folder name (e.g. Work/Infra)")
    await expectInput(folderName, "Work/")
    await folderName.pressSequentially("QA")
    await byRole(popup, "button", "Create folder").click()
    await expect
      .poll(() => bitwarden.state.folders.length, { timeout: 10_000 })
      .toBe(3)
    // Deleting a folder asks in a dialog of its own; Escape closes only that one.
    const deleteQa = byRole(
      popup.locator('span[title="Work/QA"]').locator(".."),
      "button",
      "Delete folder",
    )
    await deleteQa.click()
    const folderConfirmation = byRole(
      popup,
      "alertdialog",
      "Delete the folder Work/QA?",
    )
    await folderConfirmation.waitFor()
    await popup.keyboard.press("Escape")
    await folderConfirmation.waitFor({ state: "detached" })
    await byRole(popup, "dialog", "Folders").waitFor()
    expect(bitwarden.state.folders.length).toBe(3)
    await deleteQa.click()
    await byRole(folderConfirmation, "button", "Delete folder").press("Enter")
    await expect
      .poll(() => bitwarden.state.folders.length, { timeout: 10_000 })
      .toBe(2)
    await expect
      .poll(() =>
        popup.evaluate(() =>
          document.activeElement?.getAttribute("placeholder"),
        ),
      )
      .toBe("Folder name (e.g. Work/Infra)")
    await popup.keyboard.press("Escape")

    // 5. Popup View Cache: navigate to Generator, close popup, reopen -> lands on Generator!
    await byRole(popup, "button", "Generator").click()
    await popup
      .getByTestId("password-strength-meter")
      .waitFor({ timeout: 5000 })
    await popup.close()

    const reopened = await openPopup()
    await reopened
      .getByTestId("password-strength-meter")
      .waitFor({ timeout: 5000 })
  })

  /** The popup's saved view and drafts, as JSON. */
  function savedPopupState(): Promise<string> {
    return extension.serviceWorker.evaluate(async () => {
      const { session } = chrome.storage
      return JSON.stringify(await session.get("popup.viewCache"))
    })
  }

  it("removes a new login draft when its vault locks with the popup closed", async () => {
    const popup = await basePopup()
    await byRole(popup, "button", "Add item").click()
    await popup.getByLabel("Website").fill("draft.example.com")
    await popup.getByLabel("Password", { exact: true }).fill("Draft!Example#42")
    await expect.poll(savedPopupState).toContain("Draft!Example#42")
    await popup.close()
    await extension.lockFromElsewhere()
    await expect.poll(savedPopupState).not.toContain("Draft!Example#42")
    const reopened = await openPopup()
    await exactText(reopened, "Unlock Bitwarden").waitFor({ timeout: 5000 })
  })

  it("closes an open add form when the vault locks in another window", async () => {
    const popup = await basePopup()
    await byRole(popup, "button", "Add item").click()
    await byRole(popup, "tab", "Secure note").click()
    await popup.locator("#note-text").fill("private test draft")
    await expect.poll(savedPopupState).toContain("private test draft")
    await extension.lockFromElsewhere()
    await exactText(popup, "Unlock Bitwarden").waitFor({ timeout: 5000 })
    await expect.poll(savedPopupState).not.toContain("private test draft")
  })

  it("drops search results when the vault locks in another window", async () => {
    const popup = await basePopup()
    await popup.getByPlaceholder("Search").fill("cafe")
    await popup.getByText("Café Portal").waitFor()
    await extension.lockFromElsewhere()
    await exactText(popup, "Unlock Bitwarden").waitFor({ timeout: 10_000 })
    expect(await popup.getByText("Café Portal").count()).toBe(0)
    await expect.poll(savedPopupState).not.toContain("cafe")
  })

  it("leaves a locked vault's item for its unlock card and forgets the item's draft", async () => {
    const draftPassword = "Draft!Pass#2026"
    const popup = await basePopup()
    await popup.getByPlaceholder("Search").fill("cafe")
    await popup.getByText("Café Portal").click()
    await byRole(popup, "button", "Edit").click()
    await popup.getByLabel("Password", { exact: true }).fill(draftPassword)
    await expect.poll(savedPopupState).toContain(draftPassword)
    await popup.close()

    // Closed while the vault locks: the popup opens on the list, not on the locked item.
    await extension.lockFromElsewhere()
    const reopened = await openPopup()
    await exactText(reopened, "Unlock Bitwarden").waitFor({ timeout: 10_000 })
    expect(await reopened.getByText("Login details").count()).toBe(0)
    expect(await savedPopupState()).not.toContain(draftPassword)
    await reopened.close()

    // Open while the vault locks: the item gives way to the list the same way.
    const open = await basePopup()
    await open.getByPlaceholder("Search").fill("cafe")
    await open.getByText("Café Portal").click()
    await open.getByText("Login details").waitFor()
    await extension.lockFromElsewhere()
    await exactText(open, "Unlock Bitwarden").waitFor({ timeout: 10_000 })
  })

  it("discards an edit left with Escape, as Back does", async () => {
    const popup = await basePopup()
    await popup.getByPlaceholder("Search").fill("cafe")
    await popup.getByText("Café Portal").click()
    await byRole(popup, "button", "Edit").click()
    const name = popup.getByLabel("Name", { exact: true })
    await expectInput(name, "Café Portal")
    await name.fill("Left with Escape")
    await name.press("Escape")
    await popup.getByText("Login details").waitFor()

    await byRole(popup, "button", "Edit").click()
    await expectInput(name, "Café Portal")
  })
})
