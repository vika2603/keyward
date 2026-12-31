import type { VaultView } from "@/background/api"
import { compareNames } from "@/components/keyward/format"
import type {
  ArchivedItem,
  LoginSummary,
  NoteSummary,
  TrashedItem,
} from "@/lib/providers/types"
import { isRecordKind, RECORD_KINDS, type RecordKind } from "@/lib/vault-record"
import { storedItemView, type View } from "../views"
import { type FolderRow, folderRows } from "./folder-rows"
import { listedItemKey } from "./list-place"

export type ItemKind =
  | "all"
  | "favorites"
  | "logins"
  | "notes"
  | RecordKind
  | "archive"
  | "trash"
/** What the list shows: the site's items, or every item of a kind. */
export type ItemFilter = "site" | ItemKind

type ItemRow =
  | { type: "login"; vault: VaultView; login: LoginSummary; name: string }
  | { type: "note"; vault: VaultView; note: NoteSummary; name: string }
  | { type: "trashed"; vault: VaultView; item: TrashedItem; name: string }
  | { type: "archived"; vault: VaultView; item: ArchivedItem; name: string }

/** Row clicks and context-menu actions must open the same view, including its read-only state. */
export function itemView(row: ItemRow): View {
  const { vault } = row
  switch (row.type) {
    case "login":
      return { name: "detail", vault, login: row.login }
    case "note":
      return { name: "note", vault, note: row.note }
    case "trashed":
      return storedItemView(vault, row.item, {
        trashed: { editable: row.item.editable, deletedAt: row.item.deletedAt },
      })
    case "archived":
      return storedItemView(vault, row.item, {
        archived: {
          editable: row.item.editable,
          archivedAt: row.item.archivedAt,
        },
      })
  }
}

export type ListRow =
  | (ItemRow & {
      depth?: number
      branchKey?: string
      dragKind?: "folder" | "collection"
    })
  | FolderRow
  /** An account's heading when several are listed; its items follow it while it is open. */
  | { type: "vault"; vault: VaultView; count: number; open: boolean }

/** Select before building rows. A folded vault only needs its count, never a sorted list. */
function itemsOf(vault: VaultView, kind: ItemKind) {
  if (kind === "trash") {
    const items = vault.trashed ?? []
    return {
      count: items.length,
      rows: (): ItemRow[] =>
        items
          .toSorted(
            (first, second) => (second.deletedAt ?? 0) - (first.deletedAt ?? 0),
          )
          .map((item) => ({ type: "trashed", vault, item, name: item.name })),
    }
  }
  if (kind === "archive") {
    const items = vault.archived ?? []
    return {
      count: items.length,
      rows: (): ItemRow[] =>
        items
          .toSorted(
            (first, second) =>
              (second.archivedAt ?? 0) - (first.archivedAt ?? 0),
          )
          .map((item) => ({ type: "archived", vault, item, name: item.name })),
    }
  }
  const onlyNonLogin = kind === "notes" || isRecordKind(kind)
  let logins = onlyNonLogin ? [] : vault.logins
  let notes = kind === "logins" ? [] : (vault.notes ?? [])
  if (onlyNonLogin)
    notes = notes.filter((note) => (note.recordKind ?? "notes") === kind)
  if (kind === "favorites") {
    logins = logins.filter((login) => login.favorite)
    notes = notes.filter((note) => note.favorite)
  }
  return {
    count: logins.length + notes.length,
    rows: () =>
      liveRows(vault, logins, notes).sort((first, second) =>
        compareNames(first.name, second.name),
      ),
  }
}

function liveRows(
  vault: VaultView,
  logins: readonly LoginSummary[],
  notes: readonly NoteSummary[],
): ItemRow[] {
  const rows: ItemRow[] = []
  for (const login of logins)
    rows.push({
      type: "login",
      vault,
      login,
      name: login.title || login.username,
    })
  for (const note of notes)
    rows.push({ type: "note", vault, note, name: note.name })
  return rows
}

interface ListOptions {
  kind: ItemKind
  foldedVaults?: ReadonlySet<string>
  /** Omit for flat results. Use "all" to enumerate even the branches under collapsed parents. */
  branchOverrides?: ReadonlySet<string> | "all"
  byCollection?: boolean
  showHeadings?: boolean
}

/** Folded accounts still contribute to the total item count. */
export function rowsOf(
  vaults: readonly VaultView[],
  {
    kind,
    foldedVaults,
    branchOverrides,
    byCollection = false,
    showHeadings = vaults.length > 1,
  }: ListOptions,
): { rows: ListRow[]; itemCount: number } {
  const rows: ListRow[] = []
  let itemCount = 0
  for (const vault of vaults) {
    const section = itemsOf(vault, kind)
    itemCount += section.count
    if (kind !== "all" && !section.count) continue
    const open = !showHeadings || !foldedVaults?.has(vault.id)
    if (showHeadings)
      rows.push({ type: "vault", vault, count: section.count, open })
    if (!open) continue
    const items = section.rows()
    const listed =
      branchOverrides && vault.kind === "bitwarden"
        ? folderRows(items, {
            vaultId: vault.id,
            groups: vault.groups,
            groupingOf: (row) => itemOf(row).grouping,
            overrides: branchOverrides,
            collections: byCollection,
            allowMoves: kind !== "archive" && kind !== "trash",
          })
        : items
    for (const row of listed) rows.push(row)
  }
  return { rows, itemCount }
}

export function itemOf(row: ItemRow) {
  if (row.type === "login") return row.login
  if (row.type === "note") return row.note
  return row.item
}

/** A vault's logins, then its notes, in the order the background listed them. */
export function rowsOfVault(vault: VaultView): ListRow[] {
  return liveRows(vault, vault.logins, vault.notes ?? [])
}

export function findItemRow(rows: readonly ListRow[], key: string) {
  return rows.find(
    (row): row is ItemRow =>
      row.type !== "folder" &&
      row.type !== "vault" &&
      listedItemKey(row.vault.id, itemOf(row).id) === key,
  )
}

export function rowKey(row: ListRow): string {
  if (row.type === "folder") return `folder:${row.key}`
  if (row.type === "vault") return `vault:${row.vault.id}`
  const suffix = "branchKey" in row ? `:${row.branchKey}` : ""
  return `${row.type}:${row.vault.id}:${itemOf(row).id}${suffix}`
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
    ...(hasNotes ? (["logins"] as const) : []),
    ...(["notes", ...RECORD_KINDS] as const).filter((kind) =>
      vaults.some((v) =>
        v.notes?.some((n) => (n.recordKind ?? "notes") === kind),
      ),
    ),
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
