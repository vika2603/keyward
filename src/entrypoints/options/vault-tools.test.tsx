// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { Toaster } from "@/components/ui/toast"
import type { AccountSummary } from "@/lib/providers/bitwarden/bitwarden-provider"
import { encryptVaultBackup } from "@/lib/vault-backup"
import { VaultToolsSection } from "./vault-tools"

const ACCOUNT: AccountSummary = {
  id: "alice",
  vaultId: "bitwarden:alice",
  email: "alice@example.com",
  server: "https://vault.bitwarden.com",
  name: "",
  label: "alice@example.com",
  labelLines: ["alice@example.com"],
  unlocked: true,
}

/** Opens the backup check, picks a file with `content`, and checks it with `passphrase`. */
async function verifyBackup(content: string, passphrase: string) {
  render(
    <Toaster>
      <VaultToolsSection accounts={[ACCOUNT]} />
    </Toaster>,
  )
  fireEvent.click(screen.getByRole("button", { name: "Verify backup" }))
  const dialog = await screen.findByRole("dialog")
  const fileInput = dialog.querySelector('input[type="file"]')
  if (!fileInput) throw new Error("The dialog has no file input")
  fireEvent.change(fileInput, {
    target: { files: [new File([content], "backup.json")] },
  })
  await screen.findByText("backup.json")
  fireEvent.change(screen.getByLabelText("Backup passphrase"), {
    target: { value: passphrase },
  })
  const submit = screen
    .getAllByRole("button", { name: "Verify backup" })
    .find((button) => dialog.contains(button))
  if (!submit) throw new Error("The dialog has no submit button")
  // The file is read in the background; the button turns active once it is in.
  await expect.poll(() => submit.hasAttribute("disabled")).toBe(false)
  fireEvent.click(submit)
}

beforeEach(() => fakeBrowser.reset())
afterEach(cleanup)

describe("vault tools", () => {
  it("says what a backup holds once its passphrase opens it", async () => {
    const backup = await encryptVaultBackup(
      {
        vaultLabel: "Personal",
        exportedAt: "2026-12-05T00:00:00.000Z",
        folders: [],
        logins: [],
        notes: [],
      },
      "correct horse",
      1000,
    )

    await verifyBackup(JSON.stringify(backup), "correct horse")

    expect(
      await screen.findByText(
        "Verified (Personal): 0 logins, 0 notes, 0 folders.",
      ),
    ).toBeTruthy()
  })

  it("shows a file that is not a backup as a toast", async () => {
    await verifyBackup("not json", "correct horse")

    const shown = await screen.findByText(
      "Verification failed: wrong passphrase or invalid backup file.",
    )
    expect(shown.closest('[data-slot="toast"]')).not.toBeNull()
  })

  it("marks the export passphrase that is too short and the confirmation that differs", async () => {
    render(<VaultToolsSection accounts={[ACCOUNT]} />)
    fireEvent.click(screen.getByRole("button", { name: "Export backup" }))
    const passphrase = await screen.findByLabelText("Backup passphrase")
    const confirmation = screen.getByLabelText("Confirm passphrase")

    fireEvent.change(passphrase, { target: { value: "short" } })
    fireEvent.change(confirmation, { target: { value: "shorter" } })
    expect(passphrase.getAttribute("aria-invalid")).toBe("true")
    expect(confirmation.getAttribute("aria-invalid")).toBe("true")

    fireEvent.change(passphrase, { target: { value: "long enough" } })
    fireEvent.change(confirmation, { target: { value: "long enough" } })
    expect(passphrase.getAttribute("aria-invalid")).toBeNull()
    expect(confirmation.getAttribute("aria-invalid")).toBeNull()
  })
})
