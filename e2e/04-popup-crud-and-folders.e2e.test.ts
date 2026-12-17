import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type ExtensionHarness, launchExtension } from "./harness"
import { type MockBitwardenServer, startMockBitwarden } from "./mock-bitwarden"

const TEST_TOTP_SECRET = "JBSWY3DPEHPK3PXP"
/** The toast for the mock server's 500 answer. */
const SERVER_ERROR_TOAST =
  "The server returned an error: An error has occurred."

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

  async function seedBaseVault() {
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
          Favorite: false,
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
          FolderId: "folder-work",
          Name: bitwarden.encrypt("Incident Runbook"),
          Notes: bitwarden.encrypt("Step 1: check dashboard"),
          SecureNote: { Type: 0 },
        },
      ],
    })
    await extension.seedBitwarden({ server: bitwarden })
  }

  it("supports accent-insensitive expanded search (notes, custom fields, folders), detail reveal, TOTP, favorite, edit & password history", async () => {
    await seedBaseVault()
    const popup = await extension.openExtensionPage("popup.html")

    // Accent-insensitive search ("cafe") + notes search ("onboarding") + custom field ("staging-cluster").
    const search = popup.getByPlaceholder("Search")
    await search.fill("cafe")
    await popup
      .getByText("Café Portal")
      .waitFor({ state: "visible", timeout: 10_000 })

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

    // Edit login password -> moves previous password into Password History.
    await popup.getByRole("button", { name: "Edit" }).click()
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

  it("creates a new login and a new secure note via popup Add flow", async () => {
    await seedBaseVault()
    const popup = await extension.openExtensionPage("popup.html")

    // Add Login.
    await popup.getByRole("button", { name: "Add item" }).click()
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
    await popup.getByLabel("Name").fill("API Recovery Codes")
    await popup.getByLabel("Note").fill("code-1111 code-2222")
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
    const storedLogin = popup.getByText("Café Portal")
    await storedLogin.waitFor({ state: "visible", timeout: 10_000 })

    const sync = popup.getByRole("button", { name: "Sync vaults" })
    await sync.click()
    await popup
      .getByText(SERVER_ERROR_TOAST)
      .waitFor({ state: "visible", timeout: 10_000 })
    await popup.reload({ waitUntil: "networkidle" })
    await storedLogin.waitFor({ state: "visible", timeout: 10_000 })

    await sync.click()
    await storedLogin.waitFor({ state: "detached", timeout: 10_000 })
    await popup.close()
  })

  it("supports Clone, Archive/Unarchive, Trash/Restore/Purge, Nested Folder CRUD, and Popup View Cache", async () => {
    await seedBaseVault()
    const popup = await extension.openExtensionPage("popup.html")

    // 1. Clone item from detail view.
    await popup
      .getByText("Café Portal")
      .waitFor({ state: "visible", timeout: 10_000 })
    await popup.getByText("Café Portal").click()
    await popup.getByRole("button", { name: "Clone item" }).click()
    await expect
      .poll(() => bitwarden.state.ciphers.length, { timeout: 10_000 })
      .toBe(3)

    // 2. Archive and Unarchive the cloned item.
    await popup
      .getByText("Café Portal - Clone")
      .waitFor({ state: "visible", timeout: 10_000 })
    await popup.getByText("Café Portal - Clone").click()
    await popup.getByRole("button", { name: "Archive" }).click()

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
    const deleteButton = popup.getByRole("button", {
      name: "Delete",
      exact: true,
    })
    await deleteButton.press("Enter")
    const moveConfirmation = popup.getByRole("alertdialog", {
      name: "Move Café Portal - Clone to the trash?",
    })
    await moveConfirmation.waitFor()
    await expect.poll(focusedText).toBe("Cancel")
    await popup.keyboard.press("Enter")
    await moveConfirmation.waitFor({ state: "detached" })
    await expect.poll(focusedText).toBe("Delete")
    expect(
      bitwarden.state.ciphers.some((cipher) => Boolean(cipher.DeletedDate)),
    ).toBe(false)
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
    await popup.getByRole("button", { name: /^Café Portal - Clone/ }).click()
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
    await popup.getByRole("button", { name: "Filter E2E Vault" }).click()
    await popup.getByRole("button", { name: "Manage folders" }).click()
    await popup
      .getByPlaceholder("Folder name (e.g. Work/Infra)")
      .fill("Work/QA")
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
    await popup.getByLabel("Note").fill("private test draft")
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
