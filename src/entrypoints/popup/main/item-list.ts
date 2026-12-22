import type { VaultView } from "@/background/api"
import { compareNames } from "@/components/keyward/format"
import type {
  ArchivedItem,
  LoginSummary,
  NoteSummary,
  TrashedItem,
} from "@/lib/providers/types"
import { type FolderRow, folderRows } from "./folder-rows"

export type ItemKind =
  | "all"
  | "favorites"
  | "logins"
  | "notes"
  | "archive"
  | "trash"
/** What the list shows: the site's items, or every item of a kind. */
export type ItemFilter = "site" | ItemKind

type ItemRow =
  | { type: "login"; vault: VaultView; login: LoginSummary; name: string }
  | { type: "note"; vault: VaultView; note: NoteSummary; name: string }
  | { type: "trashed"; vault: VaultView; item: TrashedItem; name: string }
  | { type: "archived"; vault: VaultView; item: ArchivedItem; name: string }

export type ListRow =
  | (ItemRow & {
      depth?: number
      branchKey?: string
      dragKind?: "folder" | "collection"
    })
  | FolderRow
  /** An account's heading when several are listed; its items follow it while it is open. */
  | { type: "vault"; vault: VaultView; count: number; open: boolean }

function loginRows(vault: VaultView): ItemRow[] {
  return vault.logins.map((login) => ({
    type: "login",
    vault,
    login,
    name: login.title || login.username,
  }))
}

function noteRows(vault: VaultView): ItemRow[] {
  return (vault.notes ?? []).map((note) => ({
    type: "note",
    vault,
    note,
    name: note.name,
  }))
}

function isFavorite(item: ItemRow): boolean {
  if (item.type === "login") return Boolean(item.login.favorite)
  return item.type === "note" && Boolean(item.note.favorite)
}

/** A vault's items of one kind: the trash and the archive newest first, the others by name. */
function itemRowsOf(vault: VaultView, kind: ItemKind): ItemRow[] {
  if (kind === "trash") {
    return (vault.trashed ?? [])
      .toSorted(
        (first, second) => (second.deletedAt ?? 0) - (first.deletedAt ?? 0),
      )
      .map((item) => ({ type: "trashed", vault, item, name: item.name }))
  }
  if (kind === "archive") {
    return (vault.archived ?? [])
      .toSorted(
        (first, second) => (second.archivedAt ?? 0) - (first.archivedAt ?? 0),
      )
      .map((item) => ({ type: "archived", vault, item, name: item.name }))
  }
  const logins = kind === "notes" ? [] : loginRows(vault)
  const notes = kind === "logins" ? [] : noteRows(vault)
  return [...logins, ...notes]
    .filter((item) => kind !== "favorites" || isFavorite(item))
    .sort((first, second) => compareNames(first.name, second.name))
}

/**
 * Group items by vault when there are several. Folded vaults keep their headings
 * and still contribute to the total item count.
 */
export function rowsOf(
  vaults: readonly VaultView[],
  kind: ItemKind,
  foldedVaults: ReadonlySet<string>,
  foldedFolders?: ReadonlySet<string>,
  collections = false,
  headings = vaults.length > 1,
): { rows: ListRow[]; itemCount: number } {
  const rows: ListRow[] = []
  let itemCount = 0
  for (const vault of vaults) {
    const items = itemRowsOf(vault, kind)
    itemCount += items.length
    if (kind !== "all" && !items.length) continue
    const open = !headings || !foldedVaults.has(vault.id)
    if (headings) {
      rows.push({ type: "vault", vault, count: items.length, open })
    }
    if (!open) continue
    if (foldedFolders && vault.kind === "bitwarden") {
      rows.push(
        ...folderRows(
          vault.id,
          vault.groups,
          items,
          itemGrouping,
          foldedFolders,
          collections,
          kind !== "archive" && kind !== "trash",
        ),
      )
    } else rows.push(...items)
  }
  return { rows, itemCount }
}

function itemGrouping(row: ItemRow) {
  if (row.type === "login") return row.login.grouping
  if (row.type === "note") return row.note.grouping
  return row.item.grouping
}

/** A vault's logins, then its notes, in the order the background listed them. */
export function rowsOfVault(vault: VaultView): ListRow[] {
  return [...loginRows(vault), ...noteRows(vault)]
}

export function rowKey(row: ListRow): string {
  const suffix = "branchKey" in row ? `:${row.branchKey}` : ""
  switch (row.type) {
    case "folder":
      return `folder:${row.key}`
    case "vault":
      return `vault:${row.vault.id}`
    case "login":
      return `login:${row.vault.id}:${row.login.id}${suffix}`
    case "note":
      return `note:${row.vault.id}:${row.note.id}${suffix}`
    case "trashed":
      return `trashed:${row.vault.id}:${row.item.id}${suffix}`
    case "archived":
      return `archived:${row.vault.id}:${row.item.id}${suffix}`
  }
}

/** After a heading handles expand/collapse, the other arrow follows the tree. */
export function relatedRow(
  rows: readonly ListRow[],
  index: number,
  right: boolean,
) {
  const row = rows[index]
  if (!row || row.type === "vault") return
  if (right) {
    if (row.type === "folder" && row.open && !row.empty) return index + 1
    return
  }
  if (!row.depth) return
  for (let parent = index - 1; parent >= 0; parent--) {
    const candidate = rows[parent]
    if (candidate?.type === "vault") return
    if (candidate?.type === "folder" && candidate.depth < row.depth)
      return parent
  }
  return undefined
}

/** The filters offered: the site's items when `offersSite`, every item, and each kind the vaults have. */
export function offeredFilters(
  vaults: readonly VaultView[],
  offersSite: boolean,
): ItemFilter[] {
  const hasNotes = vaults.some((vault) => vault.notes?.length)
  const hasArchived = vaults.some((vault) => vault.archived?.length)
  const hasTrash = vaults.some((vault) => vault.trashed?.length)
  const hasFavorites = vaults.some(
    (vault) =>
      vault.logins.some((login) => login.favorite) ||
      vault.notes?.some((note) => note.favorite),
  )
  return [
    ...(offersSite ? (["site"] as const) : []),
    "all",
    ...(hasFavorites ? (["favorites"] as const) : []),
    ...(hasNotes ? (["logins", "notes"] as const) : []),
    ...(hasArchived ? (["archive"] as const) : []),
    ...(hasTrash ? (["trash"] as const) : []),
  ]
}

/** The filter shown: the chosen one while it is offered, else the site's items when it has some, else all. */
export function shownFilter(
  chosen: ItemFilter | null,
  offered: readonly ItemFilter[],
  siteHasItems: boolean,
): ItemFilter {
  if (chosen && offered.includes(chosen)) return chosen
  return siteHasItems ? "site" : "all"
}
