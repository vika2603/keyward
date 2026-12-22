import { isStringArray } from "@/lib/guards"
import { VaultError, type VaultGroups } from "../types"
import { valueAt } from "./api"
import { refuseEdit, requireFolder } from "./item-helpers"
import type { RepromptItem } from "./reprompt-passes"

export type PersonalChange =
  | { favorite: boolean }
  | { fromFolderId: string | null; folderId: string | null }

/** The partial-update endpoint replaces both fields. Preserve the one the user did not change. */
export function personalFields(
  groups: VaultGroups,
  cipher: Record<string, unknown>,
  change: PersonalChange,
) {
  if (valueAt(cipher, "DeletedDate"))
    throw new VaultError("The item is in the trash", "notEditable")
  const current = valueAt(cipher, "FolderId")
  const folderId = typeof current === "string" && current ? current : null
  if ("favorite" in change) return { folderId, favorite: change.favorite }

  if (valueAt(cipher, "ArchivedDate") || change.fromFolderId !== folderId)
    throw new VaultError("The item was archived or moved", "notEditable")
  if (change.folderId === folderId) return null
  return {
    folderId: requireFolder(groups, change.folderId),
    favorite: valueAt(cipher, "Favorite") === true,
  }
}

/** Validate the cached item first, then repeat the checks against the latest server copy. */
export function prepareCollectionChange(
  groups: VaultGroups,
  item: RepromptItem,
  cipher: Record<string, unknown>,
  {
    itemId,
    collectionId,
    add,
  }: { itemId: string; collectionId: string; add: boolean },
) {
  const target = groups.collections.find((entry) => entry.id === collectionId)
  if (!target) throw new VaultError("Unknown collection", "notFound")
  const requireShareable = (record: Record<string, unknown>) => {
    refuseEdit(item, record)
    if (
      target.readOnly ||
      valueAt(record, "Id") !== itemId ||
      valueAt(record, "OrganizationId") !== target.organizationId ||
      valueAt(record, "ViewPassword") === false ||
      valueAt(record, "ArchivedDate") ||
      (valueAt(record, "Reprompt") ?? 0) !== (valueAt(cipher, "Reprompt") ?? 0)
    )
      throw new VaultError("Cannot share this item", "notEditable")
  }
  requireShareable(cipher)

  // The endpoint replaces every membership, including collections missing from the local sync.
  return function nextMemberships(
    current: Record<string, unknown>,
  ): string[] | null {
    requireShareable(current)
    const ids = valueAt(current, "CollectionIds")
    if (!isStringArray(ids))
      throw new VaultError("Missing collection memberships", "bitwarden.noData")
    if (ids.includes(collectionId) === add) return null
    if (add) return [...ids, collectionId]

    const next = ids.filter((id) => id !== collectionId)
    const hasVisibleCollection = groups.collections.some(
      (entry) =>
        entry.organizationId === target.organizationId &&
        next.includes(entry.id),
    )
    if (!hasVisibleCollection)
      throw new VaultError(
        "Keep at least one visible collection",
        "notEditable",
      )
    return next
  }
}
