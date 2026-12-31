import type { VaultView } from "@/background/api"
import { folderSubtreeIds } from "@/components/keyward/folder-tree"
import type { ItemGrouping } from "@/lib/providers/types"

/** The account's own vault, as an owner beside its organizations. */
export const MY_VAULT = "mine"
/** No folder, as a choice among the folders: for items in none, or a new login put in none. */
export const NO_FOLDER = "none"

/**
 * A narrowing of one account's items to an owner, a folder and a collection, as Bitwarden's own
 * filters do; organizations, folders and collections are each account's own.
 */
export interface GroupFilter {
  /** MY_VAULT or an organization ID. */
  owner: string | null
  /** A folder ID or NO_FOLDER. */
  folder: string | null
  collection: string | null
}

const NO_GROUP_FILTER: GroupFilter = {
  owner: null,
  folder: null,
  collection: null,
}

/** The group filters of the accounts in the list. */
export interface AccountFilters {
  accountId?: string
  /** Each account's choices, by vault ID; an account without any is not narrowed. */
  choices: Readonly<Record<string, GroupFilter>>
  /** The accounts whose pickers are shown. */
  shown: readonly string[]
}

export const NO_ACCOUNT_FILTERS: AccountFilters = { choices: {}, shown: [] }

export function isFiltering(filter: GroupFilter | undefined): boolean {
  return Boolean(filter?.owner || filter?.folder || filter?.collection)
}

function fits(
  grouping: ItemGrouping | undefined,
  filter: GroupFilter,
  allowedFolders: ReadonlySet<string> | null,
) {
  if (!grouping) return false
  if (filter.owner === MY_VAULT && grouping.organizationId !== null)
    return false
  if (
    filter.owner &&
    filter.owner !== MY_VAULT &&
    grouping.organizationId !== filter.owner
  )
    return false
  if (filter.folder === NO_FOLDER && grouping.folderId !== null) return false
  if (
    allowedFolders &&
    (!grouping.folderId || !allowedFolders.has(grouping.folderId))
  )
    return false
  return (
    !filter.collection || grouping.collectionIds.includes(filter.collection)
  )
}

/** Use the same valid choices for the controls and the results after a sync. */
export function validFilter(
  vault: VaultView,
  filter = NO_GROUP_FILTER,
): GroupFilter {
  const { groups } = vault
  if (!groups || !isFiltering(filter)) return NO_GROUP_FILTER
  const ownerExists =
    filter.owner === MY_VAULT
      ? groups.organizations.length > 0
      : groups.organizations.some((org) => org.id === filter.owner)
  const owner = ownerExists ? filter.owner : null
  const folderExists =
    filter.folder === NO_FOLDER ||
    groups.folders.some((folder) => folder.id === filter.folder)
  const collection = groups.collections.find(
    (entry) =>
      entry.id === filter.collection &&
      (!owner || entry.organizationId === owner),
  )
  return {
    owner,
    folder: folderExists ? filter.folder : null,
    collection: collection?.id ?? null,
  }
}

export function scopedFilters(
  accountId?: string,
  choice?: Partial<GroupFilter>,
): AccountFilters {
  if (!accountId || !choice) return { ...NO_ACCOUNT_FILTERS, accountId }
  return {
    accountId,
    choices: { [accountId]: { ...NO_GROUP_FILTER, ...choice } },
    shown: [accountId],
  }
}

/** A vault with only the items its account's filter lets through. */
export function narrowed(
  vault: VaultView,
  filter: GroupFilter | undefined,
): VaultView {
  if (!filter || !isFiltering(filter)) return vault
  const active = validFilter(vault, filter)
  if (!isFiltering(active)) return vault
  const folders = vault.groups?.folders ?? []
  // Resolve the whole subtree once per account, even when the vault has thousands of items.
  let allowedFolders: ReadonlySet<string> | null = null
  if (active.folder && active.folder !== NO_FOLDER)
    allowedFolders = folderSubtreeIds(folders, active.folder)
  const matches = (item: { grouping?: ItemGrouping }) =>
    fits(item.grouping, active, allowedFolders)
  return {
    ...vault,
    logins: vault.logins.filter(matches),
    notes: vault.notes?.filter(matches),
    trashed: vault.trashed?.filter(matches),
    archived: vault.archived?.filter(matches),
  }
}
