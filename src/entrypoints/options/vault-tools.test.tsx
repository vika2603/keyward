// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { Toaster } from "@/components/ui/toast"
import type { AccountSummary } from "@/lib/providers/bitwarden/bitwarden-provider"
import { encryptVaultBackup } from "@/lib/vault-backup"
import { VaultToolsSection } from "./vault-tools"

/** What a batch migration answers, and how many were asked for. */
const background = vi.hoisted(() => ({
  batchResult: {} as unknown,
  batchRequests: 0,
}))

vi.mock("@/background/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/background/api")>()),
  callBackground: async (type: string) => {
    if (type === "options.batchTransfer") {
      background.batchRequests++
      return background.batchResult
    }
    if (type === "options.vaultFolders") return []
    return null
  },
}))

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

const SECOND_ACCOUNT: AccountSummary = {
  ...ACCOUNT,
  id: "bob",
  vaultId: "bitwarden:bob",
  email: "bob@example.com",
  label: "bob@example.com",
  labelLines: ["bob@example.com"],
}

/** Runs a batch migration, moving the originals when `move`, and gives the toast it ends with. */
async function migrate(move: boolean): Promise<Element> {
  render(
    <Toaster>
      <VaultToolsSection accounts={[ACCOUNT, SECOND_ACCOUNT]} />
    </Toaster>,
  )
  fireEvent.click(screen.getByRole("button", { name: "Migrate" }))
  await screen.findByRole("dialog")
  const moveSwitch = screen.getByRole("switch", { name: "Move" })
  if (move) fireEvent.click(screen.getByText("Move"))
  await expect
    .poll(() => moveSwitch.getAttribute("aria-checked"))
    .toBe(String(move))
  fireEvent.click(screen.getByRole("button", { name: "Start migration" }))
  if (move) {
    // Moving deletes the originals, so the migration asks first.
    const question = await screen.findByRole("alertdialog", {
      name: "Migrate to bob@example.com?",
    })
    expect(
      within(question).getByText("The originals move to the trash."),
    ).toBeTruthy()
    expect(background.batchRequests).toBe(0)
    fireEvent.click(
      within(question).getByRole("button", { name: "Start migration" }),
    )
  }
  const toast = (await screen.findByText(/^Done:/)).closest(
    '[data-slot="toast"]',
  )
  if (!toast) throw new Error("The result is not a toast")
  return toast
}

const marksFailure = (toast: Element) =>
  toast.querySelector(".lucide-octagon-x") !== null

beforeEach(() => {
  fakeBrowser.reset()
  background.batchRequests = 0
})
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

  it("marks a migration with a failed item as failed", async () => {
    background.batchResult = {
      created: 2,
      updated: 0,
      skipped: 0,
      moved: 0,
      kept: 0,
      failed: 1,
    }

    const toast = await migrate(false)

    expect(toast.textContent).toContain(
      "Done: 2 created, 0 updated, 0 skipped, 1 failed.",
    )
    expect(marksFailure(toast)).toBe(true)
  })

  it("says how many originals a move deleted and kept, and marks a kept one as failed", async () => {
    background.batchResult = {
      created: 2,
      updated: 0,
      skipped: 0,
      moved: 1,
      kept: 1,
      failed: 0,
    }

    const toast = await migrate(true)

    expect(toast.textContent).toContain(
      "Done: 2 created, 0 updated, 0 skipped, 0 failed; originals: 1 moved to the trash, 1 not moved.",
    )
    expect(marksFailure(toast)).toBe(true)
  })

  it("marks a migration where every item went through as done", async () => {
    background.batchResult = {
      created: 2,
      updated: 0,
      skipped: 1,
      moved: 0,
      failed: 0,
    }

    const toast = await migrate(false)

    expect(marksFailure(toast)).toBe(false)
  })
})
