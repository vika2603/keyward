import type {
  ExistingLoginChoice,
  TransferOmittedField,
  TransferTarget,
} from "@/background/api"
import { vaultLabel } from "@/components/keyward/brand-icon"
import { confirmsWithSystem } from "@/components/keyward/vault-traits"
import { type MessageKey, t } from "@/lib/i18n"
import type { VaultInfo } from "@/lib/providers/types"

export type TransferConflict = "create" | "update"

const OMITTED_FIELD_KEYS: Record<TransferOmittedField, MessageKey> = {
  attachments: "popup.detail.attachments",
  notes: "popup.transfer.omitted.notes",
  customFields: "popup.transfer.omitted.customFields",
  extraUris: "popup.transfer.omitted.extraUris",
  totp: "popup.transfer.omitted.totp",
  passkeys: "popup.transfer.omitted.passkeys",
}

/**
 * What the transfer does with the target's login for the same site and user name; null without
 * one. A background older than the view does not say, and Passwords then replaced its login.
 */
export function existingChoiceOf(
  target: TransferTarget,
): ExistingLoginChoice | null {
  if (!target.existing) return null
  if (target.onExisting) return target.onExisting
  if (target.vault.kind === "apple") return "replace"
  return target.existing.editable ? "choose" : "copy"
}

/** Whether the copy can go in a folder of the target; as for `existingChoiceOf` when unsaid. */
export function keepsFolders(target: TransferTarget): boolean {
  return target.keepsFolders ?? target.vault.kind === "bitwarden"
}

/** The choice between updating the existing login and saving a copy that a target starts on. */
export function initialConflictOf(target: TransferTarget): TransferConflict {
  return existingChoiceOf(target) === "choose" ? "update" : "create"
}

/** What the transfer does: the user's choice where the target offers one, else what it must do. */
export function conflictOf(
  target: TransferTarget,
  chosen: TransferConflict,
): TransferConflict {
  const choice = existingChoiceOf(target)
  if (choice === "replace") return "update"
  if (choice === "choose") return chosen
  return "create"
}

/** Whether the source login can go to the trash: only after a full copy, never after an update. */
export function canMoveTo(
  target: TransferTarget,
  conflict: TransferConflict,
): boolean {
  return target.canMove && conflict === "create"
}

/** The submit button's words for what the transfer will do. */
export function submitActionLabel(
  target: { vault: VaultInfo },
  conflict: TransferConflict,
  move: boolean,
): string {
  const vault = vaultLabel(target.vault)
  if (move) return t("popup.transfer.moveAction", { vault })
  if (conflict === "update") return t("popup.transfer.updateAction", { vault })
  return t("popup.transfer.copyAction", { vault })
}

/**
 * What the user should know before the transfer: the fields the target will not have, and the
 * confirmations the system asks for while reading from the source and saving in the target.
 */
export function transferNotices(
  source: VaultInfo,
  target: TransferTarget,
  importTotp: boolean,
): string[] {
  const importsCode = target.canImportTotp === true && importTotp
  const omitted = target.omittedFields.filter(
    (field) => !(field === "totp" && importsCode),
  )
  const notices: string[] = []
  if (omitted.length > 0) {
    const fields = omitted.map((field) => t(OMITTED_FIELD_KEYS[field]))
    notices.push(
      t("popup.transfer.omittedNotice", { fields: fields.join(", ") }),
    )
  }
  if (confirmsWithSystem(source))
    notices.push(t("popup.transfer.appleTouchIdHint"))
  if (confirmsWithSystem(target.vault))
    notices.push(t("popup.transfer.appleConfirmHint"))
  return notices
}
