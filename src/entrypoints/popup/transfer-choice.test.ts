import { describe, expect, it } from "vitest"
import type { TransferTarget } from "@/background/api"
import { t } from "@/lib/i18n"
import type { VaultInfo } from "@/lib/providers/types"
import {
  canMoveTo,
  conflictOf,
  initialConflictOf,
  keepsFolders,
  submitActionLabel,
  transferNotices,
} from "./transfer-choice"

const PASSWORDS: VaultInfo = {
  id: "apple",
  kind: "apple",
  label: "Passwords",
  status: "ready",
}
const WORK: VaultInfo = {
  id: "bitwarden:work",
  kind: "bitwarden",
  label: "work@example.com",
  status: "ready",
}

function target(change: Partial<TransferTarget>): TransferTarget {
  return {
    vault: WORK,
    existing: null,
    canMove: true,
    omittedFields: [],
    ...change,
  }
}

const EXISTING = { loginId: "existing", editable: true }

describe("transfer choice", () => {
  it("does what the background says a target does with its existing login", () => {
    const replacing = target({ existing: EXISTING, onExisting: "replace" })
    expect(conflictOf(replacing, "create")).toBe("update")
    const choosing = target({
      vault: PASSWORDS,
      existing: EXISTING,
      onExisting: "choose",
    })
    expect(initialConflictOf(choosing)).toBe("update")
    expect(conflictOf(choosing, "create")).toBe("create")
    expect(conflictOf(choosing, "update")).toBe("update")
    const copying = target({ existing: EXISTING, onExisting: "copy" })
    expect(conflictOf(copying, "update")).toBe("create")
  })

  it("follows the rules of a background that does not say", () => {
    expect(
      conflictOf(target({ vault: PASSWORDS, existing: EXISTING }), "create"),
    ).toBe("update")
    const editable = target({ existing: EXISTING })
    expect(initialConflictOf(editable)).toBe("update")
    expect(conflictOf(editable, "create")).toBe("create")
    const readOnly = target({ existing: { ...EXISTING, editable: false } })
    expect(conflictOf(readOnly, "update")).toBe("create")
    expect(conflictOf(target({}), "update")).toBe("create")
    expect(keepsFolders(target({}))).toBe(true)
    expect(keepsFolders(target({ vault: PASSWORDS }))).toBe(false)
    expect(keepsFolders(target({ vault: PASSWORDS, keepsFolders: true }))).toBe(
      true,
    )
  })

  it("moves the source only after a full copy", () => {
    const movable = target({ existing: EXISTING, onExisting: "choose" })
    expect(canMoveTo(movable, "create")).toBe(true)
    expect(canMoveTo(movable, "update")).toBe(false)
    expect(canMoveTo(target({ canMove: false }), "create")).toBe(false)
  })

  it("names the button after what the transfer does", () => {
    const chosen = target({})
    expect(submitActionLabel(chosen, "create", true)).toBe(
      t("popup.transfer.moveAction", { vault: WORK.label }),
    )
    expect(submitActionLabel(chosen, "update", false)).toBe(
      t("popup.transfer.updateAction", { vault: WORK.label }),
    )
    expect(submitActionLabel(chosen, "create", false)).toBe(
      t("popup.transfer.copyAction", { vault: WORK.label }),
    )
  })

  it("tells of the confirmations the system asks for while reading and saving", () => {
    const confirmingSource: VaultInfo = { ...WORK, confirmsWithSystem: true }
    const confirmingTarget = target({
      vault: { ...PASSWORDS, confirmsWithSystem: false },
    })
    expect(transferNotices(confirmingSource, confirmingTarget, false)).toEqual([
      t("popup.transfer.appleTouchIdHint"),
    ])
    expect(transferNotices(WORK, target({ vault: PASSWORDS }), false)).toEqual([
      t("popup.transfer.appleConfirmHint"),
    ])
  })

  it("leaves the code key out of the omitted fields while it is handed to the target's app", () => {
    const importing = target({
      vault: { ...PASSWORDS, confirmsWithSystem: false },
      canImportTotp: true,
      omittedFields: ["notes", "totp"],
    })
    const fields = (names: string[]) =>
      t("popup.transfer.omittedNotice", { fields: names.join(", ") })
    expect(transferNotices(WORK, importing, true)).toEqual([
      fields([t("popup.transfer.omitted.notes")]),
    ])
    expect(transferNotices(WORK, importing, false)).toEqual([
      fields([
        t("popup.transfer.omitted.notes"),
        t("popup.transfer.omitted.totp"),
      ]),
    ])
  })
})
