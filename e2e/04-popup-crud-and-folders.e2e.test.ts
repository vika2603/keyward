import type { Page } from "playwright-core"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type ExtensionHarness, launchExtension } from "./harness"
import { documentLayoutFaults } from "./layout-faults"
import {
  type MockBitwardenServer,
  mockOrganization,
  startMockBitwarden,
} from "./mock-bitwarden"

const TEST_TOTP_SECRET = "JBSWY3DPEHPK3PXP"
/** The toast for the mock server's 500 answer. */
const SERVER_ERROR_TOAST =
  "The server returned an error: An error has occurred."

async function expandFolders(popup: Page) {
  await popup.getByRole("button", { name: "Folder options" }).click()
  await popup.getByRole("menuitem", { name: "Expand all" }).click()
}

async function checkGeneratedLength(popup: Page, length: number) {
  const input = popup.getByLabel("Password", { exact: true })
  await popup
    .getByRole("button", { name: "Generate password", exact: true })
    .click()
  await expect.poll(async () => (await input.inputValue()).length).toBe(length)
}

describe("E2E 04 — Popup Item CRUD, Secure Notes, Search, Folders, Clone, Archive, Trash & View Cache", () => {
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
        {
          Id: "login-1",
          Type: 1,
          Edit: true,
          Favorite: favorite,
          Reprompt: 0,
          FolderId: "folder-infra",
          Name: bitwarden.encrypt("Café Portal"),
          Notes: bitwarden.encrypt("Secret onboarding memo"),
          Fields: [
            {
              Type: 0,
              Name: bitwarden.encrypt("Environment"),
              Value: bitwarden.encrypt("staging-cluster"),
              LinkedId: null,
            },
          ],
          Login: {
            Username: bitwarden.encrypt("alice@cafe.example"),
            Password: bitwarden.encrypt("Initial!Pass#2025"),
            Totp: bitwarden.encrypt(TEST_TOTP_SECRET),
            Uris: [
              {
                Uri: bitwarden.encrypt("https://cafe.example.com"),
                Match: null,
              },
            ],
          },
        },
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

  it("shows folder paths on both kinds of details and carries a search into a separate window", async () => {
    await seedBaseVault({ noteFolder: "folder-infra" })
    const popup = await extension.openExtensionPage("popup.html")
    await popup.setViewportSize({ width: 380, height: 600 })
    await popup.emulateMedia({ colorScheme: "dark" })
    const shot = async (view: string) => {
      expect(await popup.evaluate(documentLayoutFaults)).toEqual([])
      if (process.env.KEYWARD_UI_SHOTS_DIR)
        await popup.screenshot({
          path: `${process.env.KEYWARD_UI_SHOTS_DIR}/detail-${view}.png`,
          animations: "disabled",
        })
    }
    const path = popup.getByText("Work/Infra", { exact: true })
    await expandFolders(popup)
    const back = popup.getByRole("button", { name: "Back", exact: true })
    await popup.getByText("Incident Runbook").waitFor()
    const mainMenu = popup.getByRole("button", { name: "Keyward menu" })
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
    await popup.getByRole("button", { name: "More actions" }).click()
    await popup.getByRole("menuitem", { name: "Move to trash" }).waitFor()
    await shot("menu")
    await popup.keyboard.press("Escape")
    await path.waitFor()
    await back.click()
    await popup.getByText("Café Portal").click()
    await path.waitFor()
    await shot("login")
    await path.click()
    await popup.getByRole("button", { name: "Clear filters" }).click()
    await popup.getByText("Incident Runbook").waitFor()
    await popup.getByRole("button", { name: "Folders", exact: true }).click()
    await popup.getByRole("menuitemradio", { name: "Work/Infra" }).click()
    const search = popup.getByPlaceholder("Search")
    await search.fill("Runbook")
    await popup.getByText("Café Portal").waitFor({ state: "hidden" })
    await popup.getByText("Incident Runbook").waitFor()
    await shot("main")
    await mainMenu.click()
    await popup.getByRole("menuitem", { name: "Open in a window" }).waitFor()
    expect(
      await popup
        .getByRole("menuitem", { name: "Settings", exact: true })
        .count(),
    ).toBe(0)
    await shot("main-menu")
    const opened = extension.context.waitForEvent("page", { timeout: 6000 })
    await popup.getByRole("menuitem", { name: "Open in a window" }).click()
    const windowPage = await opened
    await windowPage.getByText("Incident Runbook").waitFor({ timeout: 6000 })
    expect(await windowPage.getByPlaceholder("Search").inputValue()).toBe(
      "Runbook",
    )
    expect(
      await windowPage.getByRole("button", { name: "Work/Infra" }).count(),
    ).toBe(1)
    const settings = windowPage.getByRole("button", {
      name: "Settings",
      exact: true,
    })
    await settings.waitFor()
    expect(
      await windowPage
        .getByRole("button", { name: "Open in a window" })
        .count(),
    ).toBe(0)
    const overflow = windowPage.getByRole("button", { name: "Keyward menu" })
    if (await overflow.count()) {
      await overflow.click()
      await windowPage.getByRole("menu").waitFor()
      expect(
        await windowPage
          .getByRole("menuitem", { name: /Open in a window|Settings/ })
          .count(),
      ).toBe(0)
      await windowPage.keyboard.press("Escape")
    } else
      await windowPage.getByRole("button", { name: "Recently used" }).waitFor()
    expect(windowPage.url()).not.toContain("Runbook")
    const options = extension.context.waitForEvent("page", { timeout: 6000 })
    await settings.click()
    const optionsPage = await options
    await optionsPage.waitForURL("**/options.html*", { timeout: 6000 })
    expect(windowPage.isClosed()).toBe(false)
    await optionsPage.close()
    await windowPage.close()
    if (!popup.isClosed()) await popup.close()
  })

  it("keeps local shortcuts and a label separate from login matching", async () => {
    await seedBaseVault()
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(5000)
    try {
      await popup.setViewportSize({ width: 380, height: 600 })
      await expandFolders(popup)
      await popup.getByText("Café Portal").click()
      await popup.getByRole("button", { name: "Label & shortcuts" }).click()
      await popup.getByLabel("Local nickname").fill("Work admin")
      await popup.getByRole("button", { name: "Label color 2" }).click()
      const link = popup.getByLabel("Shortcut 1")
      await link.fill("javascript:void(0)")
      const save = popup.getByRole("button", { name: "Save", exact: true })
      expect(await save.isDisabled()).toBe(true)
      await link.fill("https://cafe.example.com/admin")
      await save.click()
      await popup
        .getByRole("button", { name: "https://cafe.example.com/admin" })
        .waitFor()
      expect(await popup.evaluate(documentLayoutFaults)).toEqual([])
      await popup.getByRole("button", { name: "Back", exact: true }).click()
      await popup.getByText("Work admin").waitFor()
      await popup.getByText("Work admin").click()
      await popup.getByRole("button", { name: "Work admin" }).click()
      await popup.getByLabel("Local nickname").fill("")
      await popup.getByRole("button", { name: "Label color 2" }).click()
      await link.fill("")
      await save.click()
      await popup.getByRole("button", { name: "Label & shortcuts" }).waitFor()
    } finally {
      await popup.close()
    }
  })
  it("saves and finds a named machine login with no website", async () => {
    await seedBaseVault()
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(5000)
    try {
      await popup.getByRole("button", { name: "Add item" }).click()
      await popup.locator("#add-site").fill("")
      await popup.locator("#add-username").fill("machine-user")
      await popup.locator("#add-password").fill("test-password")
      const save = popup.getByRole("button", { name: "Save", exact: true })
      await popup.locator("#add-name").fill("  ")
      expect(await save.isDisabled()).toBe(true)
      await popup.locator("#add-name").fill("Studio workstation")
      await save.click()
      await popup.getByPlaceholder("Search").fill("Studio workstation")
      await popup
        .getByText("Studio workstation", { exact: true })
        .first()
        .click()
      const saved = bitwarden.state.ciphers.find(
        (cipher) => bitwarden.decrypt(cipher.Name) === "Studio workstation",
      )
      expect(saved?.Login).toMatchObject({ Uris: [] })
      await popup.getByRole("button", { name: "Edit" }).click()
      expect(await popup.locator("#edit-username").inputValue()).toBe(
        "machine-user",
      )
      expect(
        await popup
          .getByRole("textbox", { name: "Websites", exact: true })
          .first()
          .inputValue(),
      ).toBe("")
    } finally {
      await popup.close()
    }
  })

  it("keeps the website on switching add tabs and rejects blank names", async () => {
    await seedBaseVault()
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(5000)
    await popup.getByRole("button", { name: "Add item" }).click()
    const site = popup.locator("#add-site")
    await site.fill("id.example.test")
    await popup.getByRole("tab", { name: "Secure note" }).click()
    const save = popup.getByRole("button", { name: "Save", exact: true })
    await popup.locator("#note-name").fill("  ")
    expect.soft(await save.isDisabled()).toBe(true)
    await popup.locator("#note-name").fill("Operations")
    await popup.getByRole("tab", { name: "Login" }).click()
    await expect.poll(() => site.inputValue()).toBe("id.example.test")
    await popup.getByRole("tab", { name: "Secure note" }).click()
    await expect
      .poll(() => popup.locator("#note-name").inputValue())
      .toBe("Operations")
    await popup.close()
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
      const popup = await extension.openExtensionPage(
        width === 380 ? "popup.html" : "popup.html?window=1",
      )
      try {
        await popup.setViewportSize({ width, height: 600 })
        await expandFolders(popup)
        await popup.getByText("Café Portal", { exact: true }).click()
        const label = popup.getByText(account, { exact: true })
        const title = popup.getByRole("heading", {
          name: "Café Portal",
          exact: true,
        })
        await label.waitFor()
        await popup.getByText("Work/Infra", { exact: true }).waitFor()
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
        if (process.env.KEYWARD_UI_SHOTS_DIR)
          await popup.screenshot({
            path: `${process.env.KEYWARD_UI_SHOTS_DIR}/vault-${size}.png`,
            animations: "disabled",
          })
        expect(metrics.left).toBeCloseTo(heading.x, 0)
        expect(metrics.top).toBeGreaterThan(heading.y + heading.height)
        expect(metrics.lines > 1).toBe(size === "long" || size === "unbroken")
        expect(metrics.offset).toBeLessThanOrEqual(2)
        expect(metrics.gap).toBeCloseTo(6, 0)
        expect(await popup.evaluate(documentLayoutFaults)).toEqual([])
      } finally {
        await popup.close()
      }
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
    const popup = await extension.openExtensionPage("popup.html")
    await popup.setViewportSize({ width: 380, height: 600 })
    await popup.emulateMedia({ colorScheme: "dark" })
    await expandFolders(popup)
    await popup.getByText("Server recovery", { exact: true }).click()
    for (const text of [
      account,
      folder,
      "Acme Studio",
      ...paths,
      "Created",
      "Last edited",
    ]) {
      await popup.getByText(text, { exact: true }).waitFor({ timeout: 3000 })
    }
    expect(await popup.evaluate(documentLayoutFaults)).toEqual([])
    if (process.env.KEYWARD_UI_SHOTS_DIR)
      await popup.screenshot({
        path: `${process.env.KEYWARD_UI_SHOTS_DIR}/detail-organization.png`,
        animations: "disabled",
      })
    for (const name of ["Operations/Recovery", "Acme Studio", folder]) {
      await popup.getByRole("button", { name, exact: true }).click()
      await popup.getByRole("button", { name: "Clear filters" }).waitFor()
      await popup.getByRole("button", { name, exact: true }).waitFor()
      expect(await popup.getByPlaceholder("Search").inputValue()).toBe("")
      await popup.getByText("Server recovery", { exact: true }).click()
      await popup.getByText("Last edited", { exact: true }).waitFor()
    }
    await popup.keyboard.press("Escape")
    await popup.getByRole("button", { name: "Add item" }).click()
    await popup.locator("#add-site").fill("portal.example.test")
    await popup.locator("#add-username").fill("alex")
    await popup
      .getByRole("combobox", { name: "Folder" })
      .getByTitle(folder)
      .waitFor({ timeout: 4000 })
    await popup.getByRole("combobox", { name: "Owner" }).click()
    await popup.getByRole("option", { name: "Acme Studio" }).click()
    const save = popup.getByRole("button", { name: "Save", exact: true })
    expect(await save.isDisabled()).toBe(true)
    await popup.getByText("Operations/Recovery", { exact: true }).click()
    expect(await save.isEnabled()).toBe(true)
    expect(await popup.evaluate(documentLayoutFaults)).toEqual([])
    if (process.env.KEYWARD_UI_SHOTS_DIR)
      await popup.screenshot({
        path: `${process.env.KEYWARD_UI_SHOTS_DIR}/add-collection.png`,
        animations: "disabled",
      })
    await popup.close()
  })

  it("supports accent-insensitive expanded search (notes, custom fields, folders), detail reveal, TOTP, favorite, edit & password history", async () => {
    await seedBaseVault()
    const popup = await extension.openExtensionPage("popup.html")

    // Accent-insensitive search ("cafe") + notes search ("onboarding") + custom field ("staging-cluster").
    const search = popup.getByPlaceholder("Search")
    await search.fill("cafe")
    await popup
      .getByText("Café Portal")
      .waitFor({ state: "visible", timeout: 10_000 })

    await search.fill(">notes:dashboard")
    await popup.getByText("Incident Runbook").waitFor({ timeout: 5000 })
    await popup
      .getByText("Café Portal")
      .waitFor({ state: "detached", timeout: 5000 })
    await search.fill(">+login.username:*@cafe.example +name:portal")
    await popup.getByText("Café Portal").waitFor({ timeout: 5000 })
    await popup
      .getByText("Incident Runbook")
      .waitFor({ state: "detached", timeout: 5000 })
    await search.fill("staging-cluster")
    await popup
      .getByText("Café Portal")
      .waitFor({ state: "visible", timeout: 5000 })

    // Open login detail view.
    await popup.getByText("Café Portal").click()
    await popup
      .getByText("Login details")
      .waitFor({ state: "visible", timeout: 5000 })

    // Reveal password.
    await popup.getByRole("button", { name: "Show password" }).click()
    await popup
      .getByText("Initial!Pass#2025")
      .waitFor({ state: "visible", timeout: 5000 })

    // Live 6-digit TOTP code is rendered.
    await popup.getByRole("button", { name: "Show verification code" }).click()
    await expect
      .poll(async () => {
        const text = (await popup.locator("body").textContent()) ?? ""
        return /\d{6}/.test(text)
      })
      .toBe(true)

    // Star as favorite -> persisted on mock server.
    await popup.getByRole("button", { name: "Add to favorites" }).click()
    await expect
      .poll(() => bitwarden.state.ciphers[0]?.Favorite, { timeout: 5000 })
      .toBe(true)

    // Before saving, generation must follow the draft website, not the original login.
    await popup.getByRole("button", { name: "Edit" }).click()
    const addresses = popup.getByRole("textbox", {
      name: "Websites",
      exact: true,
    })
    const website = addresses.first()
    const original = await website.inputValue()
    await website.fill("https://passport.baidu.com")
    await checkGeneratedLength(popup, 14)
    await website.fill("")
    await checkGeneratedLength(popup, 20)
    await popup
      .getByRole("button", { name: "Add website", exact: true })
      .click()
    await addresses.last().fill("https://passport.baidu.com")
    await checkGeneratedLength(popup, 14)
    await addresses.last().fill("")
    await website.fill(original)

    // Edit login password -> moves previous password into Password History.
    await popup
      .getByLabel("Password", { exact: true })
      .fill("Updated!Pass#2026")
    await popup.getByRole("button", { name: "Save" }).click()
    await popup
      .getByText("Login details")
      .waitFor({ state: "visible", timeout: 10_000 })

    // Open Password History view and verify old password is kept.
    await popup.getByRole("button", { name: /Password history/ }).click()
    await popup
      .getByRole("heading", { name: "Password history" })
      .waitFor({ state: "visible", timeout: 5000 })
    await popup.close()
  })

  it("round trips structured Bitwarden items without exposing their secrets in lists", async () => {
    await seedBaseVault()
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(6000)
    await popup.setViewportSize({ width: 380, height: 600 })
    try {
      for (const [label, type, section, field, value] of [
        ["Card", 3, "Card", "number", "test-card-1234"],
        ["Identity", 4, "Identity", "passportNumber", "test-passport"],
        ["SSH key", 5, "SshKey", "privateKey", "test-only\nsecond line"],
      ] as const) {
        const name = `Example ${label}`
        await popup.getByRole("button", { name: "Add item" }).click()
        await popup.getByRole("tab", { name: label, exact: true }).click()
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
        const save = popup.getByRole("button", { name: "Save", exact: true })
        await save.click()
        const search = popup.getByPlaceholder("Search")
        await search.fill(name)
        const row = popup.getByText(name, { exact: true }).first()
        await row.waitFor()
        expect(await popup.locator("body").textContent()).not.toContain(value)
        const read = () =>
          bitwarden.state.ciphers.find((c) => c.Type === type)?.[
            section
          ] as Record<string, unknown>
        expect(bitwarden.decrypt(read()[field])).toBe(value)
        await row.click()
        await popup
          .getByRole("button", { name: "Show value" })
          .first()
          .waitFor()
        expect(await popup.locator("body").textContent()).not.toContain(value)
        await popup.getByRole("button", { name: "Edit", exact: true }).click()
        expect(await input.inputValue()).toBe(value)
        await input.fill(`${value} edited`)
        await save.click()
        await expect
          .poll(() => bitwarden.decrypt(read()[field]))
          .toBe(`${value} edited`)
        await popup.getByRole("button", { name: "Back", exact: true }).click()
        await search.fill("")
      }
    } finally {
      await popup.close()
    }
  })

  it("creates a new login and a new secure note via popup Add flow", async () => {
    await seedBaseVault()
    const popup = await extension.openExtensionPage("popup.html")

    // Add Login.
    await popup.getByRole("button", { name: "Add item" }).click()
    await popup.getByLabel("Website").fill("passport.baidu.com")
    await checkGeneratedLength(popup, 14)
    await popup.getByLabel("Website").fill("newapp.example.com")
    await popup.getByLabel("Username").fill("creator@example.test")
    await popup
      .getByLabel("Password", { exact: true })
      .fill("Str0ng!Create#Pass99")
    await popup
      .getByTestId("password-strength-meter")
      .waitFor({ state: "visible", timeout: 5000 })
    await popup.getByRole("button", { name: "Save" }).click()

    await expect
      .poll(() => bitwarden.state.ciphers.length, { timeout: 10_000 })
      .toBe(3)

    // Add Secure Note.
    await popup.getByRole("button", { name: "Add item" }).click()
    await popup.getByRole("tab", { name: "Secure note" }).click()
    await popup.locator("#note-name").fill("API Recovery Codes")
    await popup.locator("#note-text").fill("code-1111 code-2222")
    await popup.getByRole("button", { name: "Save" }).click()

    await expect
      .poll(() => bitwarden.state.ciphers.length, { timeout: 10_000 })
      .toBe(4)
    await popup.close()
  })

  it("keeps a new login's draft and the focus on Save when the server fails to save it, and saves it once when tried again", async () => {
    await seedBaseVault()
    bitwarden.failNext({ method: "POST", path: "/api/ciphers", kind: "500" })
    const popup = await extension.openExtensionPage("popup.html")

    await popup.getByRole("button", { name: "Add item" }).click()
    const site = popup.getByLabel("Website")
    const username = popup.getByLabel("Username")
    const password = popup.getByLabel("Password", { exact: true })
    await site.fill("retry.example.com")
    await username.fill("retry@example.test")
    await password.fill("Retry!Save#2026")
    const save = popup.getByRole("button", { name: "Save" })
    // Unlike a click, a key press does not wait for the button to take it.
    await expect.poll(() => save.isEnabled(), { timeout: 5000 }).toBe(true)
    await save.press("Enter")

    await popup
      .getByText(SERVER_ERROR_TOAST)
      .waitFor({ state: "visible", timeout: 10_000 })
    expect(
      await save.evaluate((button) => button === document.activeElement),
    ).toBe(true)
    expect(await site.inputValue()).toBe("retry.example.com")
    expect(await username.inputValue()).toBe("retry@example.test")
    expect(await password.inputValue()).toBe("Retry!Save#2026")
    expect(bitwarden.state.ciphers).toHaveLength(2)

    await popup.getByRole("button", { name: "Save" }).click()
    await popup
      .getByRole("button", { name: "Add item" })
      .waitFor({ state: "visible", timeout: 10_000 })
    const saved = bitwarden.state.ciphers.filter(
      (cipher) =>
        bitwarden.decrypt(
          (cipher.Login as Record<string, unknown> | undefined)?.Username,
        ) === "retry@example.test",
    )
    expect(saved).toHaveLength(1)
    expect(bitwarden.state.ciphers).toHaveLength(3)
    await popup.close()
  })

  it("keeps the stored items listed when a sync fails, and syncs on the next try", async () => {
    await seedBaseVault()
    // The server's vault is emptied, so a sync that goes through takes the items off the list.
    bitwarden.state.ciphers = []
    bitwarden.failNext({ method: "GET", path: "/api/sync", kind: "500" })
    const popup = await extension.openExtensionPage("popup.html")
    await popup.setViewportSize({ width: 380, height: 600 })
    await expandFolders(popup)
    const storedLogin = popup.getByText("Café Portal")
    await storedLogin.waitFor({ state: "visible", timeout: 10_000 })

    const sync = popup.getByRole("button", { name: "Sync vaults" })
    const position = await sync.boundingBox()
    await sync.click()
    await popup
      .getByText(SERVER_ERROR_TOAST)
      .waitFor({ state: "visible", timeout: 10_000 })
    await popup.reload({ waitUntil: "networkidle" })
    await storedLogin.waitFor({ state: "visible", timeout: 10_000 })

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
    if (process.env.KEYWARD_UI_SHOTS_DIR)
      await popup.screenshot({
        path: `${process.env.KEYWARD_UI_SHOTS_DIR}/sync-retry.png`,
        clip: { x: 0, y: 0, width: 380, height: 190 },
        animations: "disabled",
      })
    // A background sync does not run this popup's manual refresh handler.
    bitwarden.state.folders.push({
      Id: "empty",
      Name: bitwarden.encrypt("Empty") ?? "",
    })
    const other = await extension.openExtensionPage("popup.html")
    await other.getByRole("button", retry).click()
    await storedLogin.waitFor({ state: "detached", timeout: 10_000 })
    await warning.waitFor({ state: "detached" })
    await sync.waitFor()
    await popup.getByRole("button", { name: "Empty", exact: true }).waitFor()
    await other.close()
    await popup.close()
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
        {
          Id: "org-login",
          Type: 1,
          OrganizationId: "org",
          CollectionIds: ["devices"],
          Edit: true,
          Reprompt: 0,
          Name: encrypt("Laptop"),
          Login: {
            Username: encrypt("alex"),
            Password: encrypt("example"),
            Uris: [],
          },
        },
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
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(4500)
    const view = popup.getByRole("button", { name: "Folder options" })
    await view.click()
    await popup.getByRole("menuitemradio", { name: "By collection" }).click()
    const entry = popup.getByText("Laptop", { exact: true })
    const target = popup.getByRole("button", {
      name: "Acme/Team/Recovery",
      exact: true,
    })
    const confirmation = popup.getByRole("alertdialog")
    const memberships = () => bitwarden.state.ciphers[0]?.CollectionIds
    const parent = popup.getByRole("button", { name: "Acme/Team", exact: true })
    await target.click({ button: "right" })
    const filterCollection = popup.getByRole("menuitem", {
      name: "Filter by this collection",
    })
    await filterCollection.waitFor()
    expect(
      await popup.getByRole("menuitem", { name: "Rename folder" }).count(),
    ).toBe(0)
    await filterCollection.click()
    await entry.waitFor({ state: "hidden" })
    const clearFilters = popup.getByRole("button", { name: "Clear filters" })
    await clearFilters.waitFor()
    await popup
      .getByRole("button", { name: "Team/Recovery", exact: true })
      .click()
    const devices = popup.getByRole("menuitemradio", { name: "Acme/Devices" })
    await devices.waitFor()
    if (process.env.KEYWARD_UI_SHOTS_DIR)
      await popup.screenshot({
        path: `${process.env.KEYWARD_UI_SHOTS_DIR}/bw-collections.png`,
        animations: "disabled",
        clip: { x: 0, y: 0, width: 380, height: 600 },
      })
    await devices.click()
    await entry.waitFor()
    await popup.getByRole("button", { name: "Devices", exact: true }).click()
    await popup.getByRole("menuitemradio", { name: "My vault" }).click()
    await entry.waitFor({ state: "hidden" })
    await clearFilters.click()
    await entry.waitFor()
    await popup
      .getByRole("button", { name: "Acme", exact: true })
      .click({ button: "right" })
    await popup.getByRole("menuitem", { name: "Filter by this vault" }).click()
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
    await confirmation.getByRole("button", { name: "Cancel" }).click()
    await confirmation.waitFor({ state: "detached" })
    expect(memberships()).toEqual(["devices"])
    await expect.poll(() => parent.getAttribute("aria-expanded")).toBe("false")

    await dropIntoRecovery()
    // A different client adds an assignment after the popup opened.
    const stored = bitwarden.state.ciphers[0]
    if (!stored) throw new Error("Missing fixture")
    stored.CollectionIds = ["devices", "other"]
    await confirmation
      .getByRole("button", { name: "Add to collection" })
      .press("Enter")
    await expect.poll(memberships).toEqual(["devices", "other", "recovery"])
    await expect.poll(() => entry.count()).toBe(2)
    await popup.reload()
    await target.waitFor()
    await expect.poll(() => entry.count()).toBe(2)
    await entry.first().dragTo(target)
    expect(await confirmation.count()).toBe(0)
    await entry.last().click({ button: "right" })
    const remove = popup.getByRole("menuitem", {
      name: "Remove from collection",
    })
    await remove.click()
    await popup
      .getByRole("dialog")
      .getByRole("button", { name: "Team/Recovery" })
      .click()
    await confirmation.getByText(/Laptop.*Acme\/Team\/Recovery/).waitFor()
    await confirmation
      .getByRole("button", { name: "Remove from collection" })
      .press("Enter")
    await expect.poll(memberships).toEqual(["devices", "other"])
    await expect.poll(() => entry.count()).toBe(1)
    await entry.click({ button: "right" })
    await popup.getByRole("menuitem", { name: "Add to collection" }).waitFor()
    expect(await remove.count()).toBe(0)
    await popup.keyboard.press("Escape")
    await entry.click({ modifiers: ["ControlOrMeta"] })
    await popup
      .getByText("Tablet", { exact: true })
      .click({ modifiers: ["ControlOrMeta"] })
    await entry.dragTo(target)
    await confirmation
      .getByText("Add 2 items to Acme/Team/Recovery?")
      .waitFor({ timeout: 3000 })
    expect(memberships()).toEqual(["devices", "other"])
    await confirmation
      .getByRole("button", { name: "Add to collection" })
      .press("Enter")
    await expect
      .poll(() => bitwarden.state.ciphers.map((cipher) => cipher.CollectionIds))
      .toEqual([
        ["devices", "other", "recovery"],
        ["devices", "recovery"],
      ])
    await view.click()
    await popup.getByRole("menuitemradio", { name: "By folder" }).click()
    await popup.close()
  })

  it("dismisses only the context menu on the first Escape after composition", async () => {
    await seedBaseVault()
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(4000)
    const search = popup.getByRole("searchbox")
    await search.fill("cafe")
    await popup
      .getByText("Café Portal", { exact: true })
      .click({ button: "right" })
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
    await popup.close()
  })

  it("organizes a search result without leaving the search", async () => {
    await seedBaseVault()
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(4000)
    const search = popup.getByRole("searchbox")
    await search.fill("cafe")
    const login = popup.getByText("Café Portal", { exact: true })
    await login.click({ button: "right" })
    await popup.getByRole("menuitem", { name: "Add to favorites" }).click()
    await expect.poll(() => bitwarden.state.ciphers[0]?.Favorite).toBe(true)
    await login.click({ button: "right" })
    await popup
      .getByRole("menuitem", { name: "Remove from favorites" })
      .waitFor()
    await popup.getByRole("menuitem", { name: "Move to folder" }).click()
    await popup
      .getByRole("dialog")
      .getByRole("button", { name: "Work", exact: true })
      .click()
    await expect
      .poll(() => bitwarden.state.ciphers[0]?.FolderId)
      .toBe("folder-work")
    expect(await search.inputValue()).toBe("cafe")
    await search.fill("runbook")
    await popup
      .getByText("Incident Runbook", { exact: true })
      .click({ button: "right" })
    await popup.getByRole("menuitem", { name: "Move to trash" }).click()
    const dialog = popup.getByRole("alertdialog")
    await dialog.getByRole("button", { name: "Cancel" }).click()
    await dialog.waitFor({ state: "detached" })
    expect(bitwarden.state.ciphers[1]?.DeletedDate).toBeFalsy()
    await popup.close()
  })

  it("undoes a batch favorite without unmarking an existing favorite", async () => {
    await seedBaseVault({ favorite: true })
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(4500)
    try {
      await expandFolders(popup)
      const login = popup.getByText("Café Portal", { exact: true })
      const note = popup.getByText("Incident Runbook", { exact: true })
      await login.click({ modifiers: ["ControlOrMeta"] })
      await note.click({ modifiers: ["ControlOrMeta"] })
      await note.click({ button: "right" })
      await popup.getByRole("menuitem", { name: "Add to favorites" }).click()
      const favorites = () =>
        bitwarden.state.ciphers.map((item) => item.Favorite)
      await expect.poll(favorites).toEqual([true, true])
      await popup.getByRole("button", { name: "Undo", exact: true }).click()
      await expect.poll(favorites).toEqual([true, false])
    } finally {
      await popup.close()
    }
  })

  it("moves selected logins and notes together from the list and undoes the batch", async () => {
    await seedBaseVault()
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(4000)
    try {
      await expandFolders(popup)
      const login = popup.getByText("Café Portal", { exact: true })
      const note = popup.getByText("Incident Runbook", { exact: true })
      await login.click({ modifiers: ["ControlOrMeta"] })
      await note.click({ modifiers: ["Shift"] })
      await login.click({ button: "right" })
      await popup
        .getByRole("menuitem", { name: "Move 2 items to folder" })
        .click()
      await popup
        .getByRole("button", { name: "No folder", exact: true })
        .click()
      const ids = () => bitwarden.state.ciphers.map((item) => item.FolderId)
      await expect.poll(ids).toEqual([null, null])
      await popup.getByRole("button", { name: "Undo", exact: true }).click()
      await expect.poll(ids).toEqual(["folder-infra", "folder-work"])
    } finally {
      await popup.close()
    }
  })

  it("searches paths and nests a folder from the login editor", async () => {
    bitwarden.reset({
      folders: Array.from({ length: 10 }, (_, i) => ({
        Id: `f${i}`,
        Name: bitwarden.encrypt(`Home/Room ${i}`) ?? "",
      })),
    })
    await extension.seedBitwarden({ server: bitwarden })
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(4500)
    try {
      await popup.setViewportSize({ width: 380, height: 600 })
      await popup.getByRole("button", { name: "Add item" }).click()
      const folder = popup.getByRole("combobox", {
        name: "Folder",
        exact: true,
      })
      await folder.click()
      const search = popup.getByPlaceholder("Search folders")
      await search.fill("room 7")
      await popup.getByRole("option", { name: "Home/Room 7" }).click()
      await folder.getByTitle("Home/Room 7").waitFor()
      await popup.getByRole("button", { name: "Create folder" }).click()
      const dialog = popup.getByRole("dialog")
      await dialog.getByRole("textbox").fill("Router")
      await dialog.getByRole("combobox", { name: "Nest folder under" }).click()
      await search.fill("Room 2")
      await popup.getByRole("option", { name: "Home/Room 2" }).click()
      await dialog.getByRole("button", { name: "Create folder" }).click()
      await folder.getByTitle("Home/Room 2/Router").waitFor()
      expect(bitwarden.state.ciphers).toHaveLength(0)
      expect(bitwarden.decrypt(bitwarden.state.folders.at(-1)?.Name)).toBe(
        "Home/Room 2/Router",
      )
    } finally {
      await popup.close()
    }
  })

  it("creates the first folder inline without submitting the draft, then moves to another new folder", async () => {
    bitwarden.reset()
    await extension.seedBitwarden({ server: bitwarden })
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(4500)
    try {
      await popup.setViewportSize({ width: 380, height: 600 })
      await popup.getByRole("button", { name: "Add item" }).click()
      await popup.locator("#add-name").fill("Router")
      await popup.locator("#add-password").fill("test-value")
      const create = popup.getByRole("button", {
        name: "Create folder",
        exact: true,
      })
      await create.click()
      const input = popup.getByRole("dialog").getByRole("textbox")
      await input.fill("Home/Lab")
      await input.press("Enter")
      await popup
        .getByRole("combobox", { name: "Folder" })
        .getByTitle("Home/Lab")
        .waitFor()
      expect(bitwarden.state.ciphers).toHaveLength(0)
      expect(await popup.locator("#add-name").inputValue()).toBe("Router")
      await popup.getByRole("button", { name: "Save", exact: true }).click()
      const item = popup.getByText("Router", { exact: true }).first()
      await item.waitFor()
      expect(bitwarden.state.ciphers[0]?.FolderId).toBe(
        bitwarden.state.folders[0]?.Id,
      )
      await item.click({ button: "right" })
      await popup.getByRole("menuitem", { name: "Move to folder" }).click()
      await create.click()
      await input.fill("Office")
      await input.press("Enter")
      await expect.poll(() => bitwarden.state.folders.length).toBe(2)
      await expect
        .poll(() => bitwarden.state.ciphers[0]?.FolderId)
        .toBe(bitwarden.state.folders[1]?.Id)
      await popup.getByRole("button", { name: "Undo", exact: true }).click()
      await expect
        .poll(() => bitwarden.state.ciphers[0]?.FolderId)
        .toBe(bitwarden.state.folders[0]?.Id)
    } finally {
      await popup.close()
    }
  })

  it("reveals new empty folders in the unified list, even beyond the viewport", async () => {
    bitwarden.reset({
      folders: Array.from({ length: 40 }, (_, i) => ({
        Id: `test-${i}`,
        Name: bitwarden.encrypt(`Other ${i}`) ?? "",
      })),
    })
    await extension.seedBitwarden({ server: bitwarden })
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(4500)
    try {
      await popup.setViewportSize({ width: 380, height: 600 })
      const create = async (name: string) => {
        await popup
          .getByRole("button", { name: "Folders", exact: true })
          .click()
        await popup.getByRole("menuitem", { name: "Create folder" }).click()
        const input = popup.getByRole("dialog").getByRole("textbox")
        await input.fill(name)
        await input.press("Enter")
        await popup.getByRole("dialog").waitFor({ state: "detached" })
        const row = popup.getByRole("button", { name, exact: true })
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
      const parent = popup.getByRole("button", {
        name: "Z Folder",
        exact: true,
      })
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
      await popup.getByText("No matches", { exact: true }).first().waitFor()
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
      await popup.getByText("No matches", { exact: true }).first().waitFor()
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
      await popup
        .getByRole("button", { name: "A Folder", exact: true })
        .waitFor()
      expect(
        await popup.evaluate(() =>
          localStorage.getItem("keyward.expandedFolderIds"),
        ),
      ).not.toContain("Z Folder")
    } finally {
      await popup.close()
    }
  })

  it("creates a root folder, adds a child from the tree and starts an item in it", async () => {
    bitwarden.reset({
      folders: [{ Id: "existing", Name: bitwarden.encrypt("Work") ?? "" }],
    })
    await extension.seedBitwarden({ server: bitwarden })
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(4500)
    try {
      await popup.setViewportSize({ width: 380, height: 600 })
      await popup.getByRole("button", { name: "Folders", exact: true }).click()
      await popup.getByRole("menuitem", { name: "Create folder" }).click()
      const input = popup.getByRole("dialog").getByRole("textbox")
      await input.fill("Work")
      expect(
        await popup
          .getByRole("dialog")
          .getByRole("button", { name: "Create folder" })
          .isDisabled(),
      ).toBe(true)
      await input.fill("Servers")
      await input.press("Enter")
      const root = popup.getByRole("button", { name: "Servers", exact: true })
      await root.hover()
      await popup
        .locator("[data-index]")
        .filter({ has: root })
        .getByRole("button", { name: "New subfolder" })
        .click()
      await input.fill("Lab")
      await input.press("Enter")
      await popup
        .getByRole("button", { name: "Servers/Lab", exact: true })
        .click({ button: "right" })
      await popup.getByRole("menuitem", { name: "Add item" }).click()
      const folder = popup.getByRole("combobox", { name: "Folder" })
      await folder.getByTitle("Servers/Lab").waitFor()
      await popup.getByRole("tab", { name: "Secure note" }).click()
      await folder.getByTitle("Servers/Lab").waitFor()
      await popup.getByRole("button", { name: "Back", exact: true }).click()
    } finally {
      await popup.close()
    }
  })

  it("manages a nested folder and moves a selection to No folder with a single undo", async () => {
    await seedBaseVault()
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(4000)
    await popup.setViewportSize({ width: 380, height: 600 })
    const work = popup.getByRole("button", { name: "Work", exact: true })
    const login = popup.getByText("Café Portal", { exact: true })
    const note = popup.getByText("Incident Runbook", { exact: true })
    const view = popup.getByRole("button", { name: "Folder options" })
    await view.click()
    await popup.getByRole("menuitem", { name: "Collapse all" }).click()
    await login.waitFor({ state: "detached" })
    await view.click()
    await popup.getByRole("menuitem", { name: "Expand all" }).click()
    await login.waitFor()
    const folderAction = async (action: string, name: string) => {
      await popup.getByRole("menuitem", { name: action }).click()
      const input = popup.getByRole("dialog").getByRole("textbox")
      await input.fill(name)
      await input.press("Enter")
    }
    await work.click({ button: "right" })
    await folderAction("New subfolder", "Draft")
    const draft = popup.getByRole("button", { name: "Work/Draft", exact: true })
    await draft.click({ button: "right" })
    await folderAction("Rename folder", "Work/New")
    const renamed = popup.getByRole("button", { name: "Work/New", exact: true })
    await renamed.click({ button: "right" })
    await popup.getByRole("menuitem", { name: "Delete folder" }).click()
    await popup
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete folder" })
      .press("Enter")
    await renamed.waitFor({ state: "detached" })
    expect(bitwarden.state.folders).toHaveLength(2)
    await login.click({ modifiers: ["ControlOrMeta"] })
    await note.click({ modifiers: ["Shift"] })
    expect(await popup.locator("[data-selected=true]").count()).toBe(2)
    await work.click({ button: "right" })
    await popup.getByRole("menuitem", { name: "Rename folder" }).hover()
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
    await popup.getByRole("button", { name: "Undo", exact: true }).click()
    await expect.poll(folders).toEqual(["folder-infra", "folder-work"])
    await popup.close()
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
    const popup = await extension.openExtensionPage("popup.html")
    await expandFolders(popup)
    const parent = popup.getByRole("button", { name: "Parent", exact: true })
    await parent.waitFor()
    await parent.evaluate((element) => {
      const list = element.closest("div.overflow-y-auto")
      if (list) list.scrollTop = list.scrollHeight
    })
    await parent.waitFor({ state: "detached", timeout: 4000 })
    await popup
      .getByRole("button", { name: "Parent/Folder 49" })
      .press("ArrowLeft")
    await parent.waitFor({ timeout: 4000 })
    await expect
      .poll(() =>
        parent.evaluate((element) => element === document.activeElement),
      )
      .toBe(true)
    await popup.close()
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
    const popup = await extension.openExtensionPage("popup.html")
    popup.setDefaultTimeout(4000)
    await popup.setViewportSize({ width: 380, height: 600 })
    const first = popup.getByText(nameOf(0), { exact: true })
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
    await popup.getByRole("button", { name: "Back" }).waitFor()
    await first.waitFor()
    await popup.close()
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
    const popup = await extension.openExtensionPage("popup.html")
    const first = popup.getByRole("button", { name: "Folder 00", exact: true })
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
    const note = popup.getByText("Loose note", { exact: true })
    await note.hover()
    await first.waitFor({ state: "detached" })
    const start = await scrollTop()
    const search = popup.getByRole("searchbox")
    await search.fill("Loose")
    await popup.getByText("Loose note", { exact: true }).waitFor()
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
    await popup.close()
  })

  it("drags logins and notes into folders, persists the move and supports undo", async () => {
    await seedBaseVault({ favorite: true, noteFolder: null })
    const popup = await extension.openExtensionPage("popup.html")
    await expandFolders(popup)
    const work = popup.getByRole("button", { name: "Work", exact: true })
    const infra = popup.getByRole("button", { name: "Work/Infra", exact: true })
    const login = popup.getByText("Café Portal", { exact: true })
    const note = popup.getByText("Incident Runbook", { exact: true })
    const loginFolder = () => bitwarden.state.ciphers[0]?.FolderId
    const noteFolder = () => bitwarden.state.ciphers[1]?.FolderId

    await login.dragTo(work)
    await expect.poll(loginFolder).toBe("folder-work")
    expect(bitwarden.state.ciphers[0]?.Favorite).toBe(true)
    await popup.getByRole("button", { name: "Undo", exact: true }).click()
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
    await popup.close()
  })

  it("supports Clone, Archive/Unarchive, Trash/Restore/Purge, Nested Folder CRUD, and Popup View Cache", async () => {
    await seedBaseVault()
    const popup = await extension.openExtensionPage("popup.html")

    // 1. Clone item from detail view.
    await expandFolders(popup)
    await popup
      .getByText("Café Portal")
      .waitFor({ state: "visible", timeout: 10_000 })
    await popup.getByText("Café Portal").click()
    const more = popup.getByRole("button", { name: "More actions" })
    await more.click()
    await popup.getByRole("menuitem", { name: "Clone item" }).click()
    await expect
      .poll(() => bitwarden.state.ciphers.length, { timeout: 10_000 })
      .toBe(3)

    // 2. Archive and Unarchive the cloned item.
    await popup
      .getByText("Café Portal - Clone")
      .waitFor({ state: "visible", timeout: 10_000 })
    await popup.getByText("Café Portal - Clone").click()
    await more.click()
    await popup.getByRole("menuitem", { name: "Archive" }).click()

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
    await popup.getByRole("combobox", { name: "Show" }).click()
    await popup.getByRole("option", { name: "Archive" }).click()
    // The row's Unarchive button names the item too.
    const archivedClone = popup.getByRole("button", {
      name: /^Café Portal - Clone/,
    })
    await archivedClone.waitFor({ state: "visible", timeout: 10_000 })
    await archivedClone.click({ button: "right" })
    await popup.getByRole("menuitem", { name: "Unarchive" }).waitFor()
    await popup.keyboard.press("Escape")
    await archivedClone.click()
    await popup.getByRole("button", { name: "Unarchive" }).click()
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
    await popup.getByRole("combobox", { name: "Show" }).click()
    await popup.getByRole("option", { name: "All" }).click()
    // The row's copy buttons name the login too.
    await popup.getByRole("button", { name: /^Café Portal - Clone/ }).click()
    const focusedText = () =>
      popup.evaluate(() => document.activeElement?.textContent)
    // Delete asks in a dialog that starts on Cancel, so a second Enter cancels.
    const deleteButton = popup.getByRole("menuitem", {
      name: "Move to trash",
      exact: true,
    })
    await more.press("Enter")
    await deleteButton.press("Enter")
    const moveConfirmation = popup.getByRole("alertdialog", {
      name: "Move Café Portal - Clone to the trash?",
    })
    await moveConfirmation.waitFor()
    await expect.poll(focusedText).toBe("Cancel")
    await popup.keyboard.press("Enter")
    await moveConfirmation.waitFor({ state: "detached" })
    await expect
      .poll(() =>
        more.evaluate((element) => element === document.activeElement),
      )
      .toBe(true)
    expect(
      bitwarden.state.ciphers.some((cipher) => Boolean(cipher.DeletedDate)),
    ).toBe(false)
    await more.press("Enter")
    await deleteButton.press("Enter")
    await moveConfirmation
      .getByRole("button", { name: "Move to trash" })
      .press("Enter")
    await expect
      .poll(
        () =>
          bitwarden.state.ciphers.some((cipher) => Boolean(cipher.DeletedDate)),
        { timeout: 10_000 },
      )
      .toBe(true)

    await popup.getByRole("combobox", { name: "Show" }).click()
    await popup.getByRole("option", { name: "Trash" }).click()
    // The row's Restore and Delete permanently buttons name the item too.
    await popup
      .getByRole("button", { name: /^Café Portal - Clone/ })
      .click({ button: "right" })
    await popup.getByRole("menuitem", { name: "Restore" }).waitFor()
    await popup.getByRole("menuitem", { name: "View details" }).click()
    // A double click opens the dialog once and leaves the item in the trash.
    await popup
      .getByRole("button", { name: "Delete permanently", exact: true })
      .dblclick()
    const purgeConfirmation = popup.getByRole("alertdialog", {
      name: "Delete Café Portal - Clone permanently?",
    })
    await purgeConfirmation.waitFor()
    await expect.poll(focusedText).toBe("Cancel")
    expect(bitwarden.state.ciphers.length).toBe(3)
    await purgeConfirmation
      .getByRole("button", { name: "Delete permanently" })
      .press("Enter")
    await expect
      .poll(() => bitwarden.state.ciphers.length, { timeout: 10_000 })
      .toBe(2)

    // 4. Nested Folder CRUD via Manage folders dialog.
    await popup.getByRole("combobox", { name: "Show" }).click()
    await popup.getByRole("option", { name: "All" }).click()
    const parent = popup.getByRole("button", { name: "Work", exact: true })
    const child = popup.getByRole("button", { name: "Work/Infra", exact: true })
    const portal = popup.getByText("Café Portal", { exact: true })
    await parent.press("ArrowRight")
    await expect
      .poll(() => child.evaluate((button) => button === document.activeElement))
      .toBe(true)
    await popup.keyboard.press("ArrowRight")
    await expect
      .poll(() =>
        portal.evaluate((label) => document.activeElement?.contains(label)),
      )
      .toBe(true)
    await popup.keyboard.press("ArrowLeft")
    await expect
      .poll(() => child.evaluate((button) => button === document.activeElement))
      .toBe(true)
    await popup.keyboard.press("ArrowLeft")
    await portal.waitFor({ state: "detached" })
    await popup.keyboard.press("ArrowLeft")
    await expect
      .poll(() =>
        parent.evaluate((button) => button === document.activeElement),
      )
      .toBe(true)
    await popup.getByText("Incident Runbook").click()
    await popup.getByRole("button", { name: "Back", exact: true }).click()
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
    const folders = popup.getByRole("button", { name: "Folders", exact: true })
    await folders.click()
    await popup.getByRole("menuitemradio", { name: "Work/Infra" }).click()
    await popup.getByText("Café Portal", { exact: true }).waitFor()
    await popup.getByText("Incident Runbook").waitFor({ state: "detached" })
    await popup.getByRole("button", { name: "Work/Infra" }).click()
    await popup
      .getByRole("menuitemradio", { name: "Work", exact: true })
      .click()
    await popup.getByText("Incident Runbook").waitFor()
    await popup.getByText("Café Portal", { exact: true }).waitFor()
    await popup.getByRole("button", { name: "Work", exact: true }).click()
    await popup.getByRole("menuitemradio", { name: "All folders" }).click()
    await folders.click()
    await popup.getByRole("menuitem", { name: "Manage folders" }).click()
    await popup
      .locator('span[title="Work"]')
      .locator("..")
      .getByRole("button", { name: "New subfolder" })
      .click()
    const folderName = popup.getByPlaceholder("Folder name (e.g. Work/Infra)")
    await expect.poll(() => folderName.inputValue()).toBe("Work/")
    await folderName.pressSequentially("QA")
    await popup.getByRole("button", { name: "Create folder" }).click()
    await expect
      .poll(() => bitwarden.state.folders.length, { timeout: 10_000 })
      .toBe(3)
    // Deleting a folder asks in a dialog of its own; Escape closes only that one.
    const deleteQa = popup
      .locator('span[title="Work/QA"]')
      .locator("..")
      .getByRole("button", { name: "Delete folder" })
    await deleteQa.click()
    const folderConfirmation = popup.getByRole("alertdialog", {
      name: "Delete the folder Work/QA?",
    })
    await folderConfirmation.waitFor()
    await popup.keyboard.press("Escape")
    await folderConfirmation.waitFor({ state: "detached" })
    await popup.getByRole("dialog", { name: "Folders" }).waitFor()
    expect(bitwarden.state.folders.length).toBe(3)
    await deleteQa.click()
    await folderConfirmation
      .getByRole("button", { name: "Delete folder" })
      .press("Enter")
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
    await popup.getByRole("button", { name: "Generator" }).click()
    await popup
      .getByTestId("password-strength-meter")
      .waitFor({ state: "visible", timeout: 5000 })
    await popup.close()

    const reopened = await extension.openExtensionPage("popup.html")
    await reopened
      .getByTestId("password-strength-meter")
      .waitFor({ state: "visible", timeout: 5000 })
    await reopened.close()
  })

  /** The popup's saved view and drafts, as JSON. */
  function savedPopupState(): Promise<string> {
    return extension.serviceWorker.evaluate(async () => {
      const { session } = (
        globalThis as unknown as {
          chrome: {
            storage: {
              session: {
                get(key: string): Promise<Record<string, unknown>>
              }
            }
          }
        }
      ).chrome.storage
      return JSON.stringify(await session.get("popup.viewCache"))
    })
  }

  it("removes a new login draft when its vault locks with the popup closed", async () => {
    await seedBaseVault()
    const popup = await extension.openExtensionPage("popup.html")
    await popup.getByRole("button", { name: "Add item" }).click()
    await popup.getByLabel("Website").fill("draft.example.com")
    await popup.getByLabel("Password", { exact: true }).fill("Draft!Example#42")
    await expect.poll(savedPopupState).toContain("Draft!Example#42")
    await popup.close()
    await extension.lockFromElsewhere()
    await expect.poll(savedPopupState).not.toContain("Draft!Example#42")
    const reopened = await extension.openExtensionPage("popup.html")
    await reopened
      .getByText("Unlock Bitwarden", { exact: true })
      .waitFor({ timeout: 5000 })
    await reopened.close()
  })

  it("closes an open add form when the vault locks in another window", async () => {
    await seedBaseVault()
    const popup = await extension.openExtensionPage("popup.html")
    await popup.getByRole("button", { name: "Add item" }).click()
    await popup.getByRole("tab", { name: "Secure note" }).click()
    await popup.locator("#note-text").fill("private test draft")
    await expect.poll(savedPopupState).toContain("private test draft")
    await extension.lockFromElsewhere()
    await popup
      .getByText("Unlock Bitwarden", { exact: true })
      .waitFor({ timeout: 5000 })
    await expect.poll(savedPopupState).not.toContain("private test draft")
    await popup.close()
  })

  it("drops search results when the vault locks in another window", async () => {
    await seedBaseVault()
    const popup = await extension.openExtensionPage("popup.html")
    await popup.getByPlaceholder("Search").fill("cafe")
    await popup.getByText("Café Portal").waitFor()
    await extension.lockFromElsewhere()
    await popup
      .getByText("Unlock Bitwarden", { exact: true })
      .waitFor({ timeout: 10_000 })
    expect(await popup.getByText("Café Portal").count()).toBe(0)
    await expect.poll(savedPopupState).not.toContain("cafe")
    await popup.close()
  })

  it("leaves a locked vault's item for its unlock card and forgets the item's draft", async () => {
    const draftPassword = "Draft!Pass#2026"
    await seedBaseVault()
    const popup = await extension.openExtensionPage("popup.html")
    await popup.getByPlaceholder("Search").fill("cafe")
    await popup.getByText("Café Portal").click()
    await popup.getByRole("button", { name: "Edit" }).click()
    await popup.getByLabel("Password", { exact: true }).fill(draftPassword)
    await expect.poll(savedPopupState).toContain(draftPassword)
    await popup.close()

    // Closed while the vault locks: the popup opens on the list, not on the locked item.
    await extension.lockFromElsewhere()
    const reopened = await extension.openExtensionPage("popup.html")
    await reopened
      .getByText("Unlock Bitwarden", { exact: true })
      .waitFor({ timeout: 10_000 })
    expect(await reopened.getByText("Login details").count()).toBe(0)
    expect(await savedPopupState()).not.toContain(draftPassword)
    await reopened.close()

    // Open while the vault locks: the item gives way to the list the same way.
    await seedBaseVault()
    const open = await extension.openExtensionPage("popup.html")
    await open.getByPlaceholder("Search").fill("cafe")
    await open.getByText("Café Portal").click()
    await open.getByText("Login details").waitFor()
    await extension.lockFromElsewhere()
    await open
      .getByText("Unlock Bitwarden", { exact: true })
      .waitFor({ timeout: 10_000 })
    await open.close()
  })

  it("discards an edit left with Escape, as Back does", async () => {
    await seedBaseVault()
    const popup = await extension.openExtensionPage("popup.html")
    await popup.getByPlaceholder("Search").fill("cafe")
    await popup.getByText("Café Portal").click()
    await popup.getByRole("button", { name: "Edit" }).click()
    const name = popup.getByLabel("Name", { exact: true })
    await expect.poll(() => name.inputValue()).toBe("Café Portal")
    await name.fill("Left with Escape")
    await name.press("Escape")
    await popup.getByText("Login details").waitFor()

    await popup.getByRole("button", { name: "Edit" }).click()
    await expect.poll(() => name.inputValue()).toBe("Café Portal")
    await popup.close()
  })
})
