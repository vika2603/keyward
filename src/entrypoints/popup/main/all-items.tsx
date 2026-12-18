import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual"
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  FolderMinusIcon,
  SearchXIcon,
} from "lucide-react"
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { createPortal } from "react-dom"
import type { VaultView } from "@/background/api"
import { BrandIcon, vaultLabel } from "@/components/keyward/brand-icon"
import { ConfirmDialog } from "@/components/keyward/confirm-dialog"
import { compareNames } from "@/components/keyward/format"
import { SiteIcon } from "@/components/keyward/site-icon"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { type MessageKey, t } from "@/lib/i18n"
import type {
  ArchivedItem,
  LoginSummary,
  NoteSummary,
  TrashedItem,
} from "@/lib/providers/types"
import type { Settings } from "@/lib/settings"
import type { View } from "../views"
import { FoldToggle } from "./fold-toggle"
import {
  FolderHeading,
  type FolderRow,
  type FolderView,
  folderRows,
  ViewSwitch,
} from "./folder-view"
import {
  GroupFilterBar,
  GroupFilterButton,
  GroupFilterContext,
  isFiltering,
  scopedFilters,
  validFilter,
} from "./group-filter"
import { ArchivedRow, LoginRow, NoteRow, TrashedRow } from "./item-rows"
import { ListMenu } from "./list-menu"
import { LockVaultButton } from "./lock-vault"
import { useDragScroll } from "./use-drag-scroll"
import { useFolderDrag } from "./use-folder-drag"
import { useResultAnnouncement } from "./use-result-announcement"
import { useRowSelection } from "./use-row-selection"

type ItemKind = "all" | "favorites" | "logins" | "notes" | "archive" | "trash"
/** What the list shows: the site's items, or every item of a kind. */
export type ItemFilter = "site" | ItemKind

const KIND_LABELS: Record<ItemKind, MessageKey> = {
  all: "popup.main.itemKind.all",
  favorites: "popup.main.itemKind.favorites",
  logins: "popup.main.itemKind.logins",
  notes: "popup.main.itemKind.notes",
  archive: "popup.main.itemKind.archive",
  trash: "popup.main.itemKind.trash",
}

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
/**
 * The vaults whose part of the list of every item was last left folded, as a JSON list of vault
 * IDs. A view preference of the popup, kept in its own page storage so it is known before the
 * first draw.
 */
const FOLDED_VAULTS_KEY = "keyward.allItemsFoldedVaults"

function savedFoldedVaults(): ReadonlySet<string> {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(FOLDED_VAULTS_KEY) ?? "[]",
    )
    const ids = Array.isArray(saved) ? saved : []
    return new Set(ids.filter((id) => typeof id === "string"))
  } catch {
    return new Set()
  }
}

/** Estimated heights in pixels; each row is measured once it is drawn. */
const VAULT_ROW_HEIGHT = 28
const ITEM_ROW_HEIGHT = { standard: 54, compact: 38 }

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
    // The trash lists what was deleted last first.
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
 * Each vault's items of the chosen kind, sorted by name, under the vault's name when there are
 * several; a folded vault shows only its name. The count is of every item, folded or not.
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

function keyOf(row: ListRow): string {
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
function relatedRow(rows: readonly ListRow[], index: number, right: boolean) {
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

function rowButton(list: HTMLElement | null, index: number) {
  return list?.querySelector<HTMLButtonElement>(
    `[data-index="${index}"] [data-row]`,
  )
}

/**
 * Rows of logins and notes in the popup's list area. Only the rows near the visible part are drawn,
 * so thousands of rows scroll as smoothly as a few. The rows scroll with the list area, below
 * whatever comes before them there.
 */
export function VirtualRows({
  rows,
  density,
  scrollElement,
  nameFirst = false,
  lockEach = false,
  onToggleVault,
  folderView,
  onNavigate,
  onOpenLogin,
  onOpenNote,
  onOpenTrashed,
  onOpenArchived,
  onChanged,
}: {
  rows: readonly ListRow[]
  density: Settings["density"]
  /** The element that scrolls the rows. */
  scrollElement: RefObject<HTMLDivElement | null>
  /** Shows each login's name above its username, as in a list sorted by name. */
  nameFirst?: boolean
  /** Gives each account's heading a lock, for when more than one vault is unlocked. */
  lockEach?: boolean
  folderView?: FolderView
  /** Folds or unfolds an account's part of the rows, from its heading. */
  onToggleVault?: (vaultId: string) => void
  onNavigate?: (view: View) => void
  onOpenLogin: (vault: VaultView, login: LoginSummary) => void
  onOpenNote: (vault: VaultView, note: NoteSummary) => void
  onOpenTrashed?: (vault: VaultView, item: TrashedItem) => void
  onOpenArchived?: (vault: VaultView, item: ArchivedItem) => void
  /** An item left the trash or an account locked; the list loads again. */
  onChanged?: () => void
}) {
  const [highlight, setHighlight] = useState<ListRow | null>(null)
  const selection = useRowSelection(rows)
  const folders = useFolderDrag(onChanged, folderView, selection.clear)
  const draggedIndex = useMemo(() => {
    if (!folders.sourceKey) return -1
    return rows.findIndex((row) => keyOf(row) === folders.sourceKey)
  }, [rows, folders.sourceKey])
  useDragScroll(scrollElement, draggedIndex >= 0, (element) => {
    if (folders.unfile && element?.closest("[data-unfile]"))
      return folders.hoverAt(folders.unfile)
    const heading = element?.closest('[data-row^="folder:"]')
    const index = heading?.closest<HTMLElement>("[data-index]")?.dataset.index
    const row = rows[Number(index)]
    folders.hoverAt(row?.type === "folder" ? row : null)
  })
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  /** How far the rows start below the top of the scrolled content. */
  const [scrollMargin, setScrollMargin] = useState(0)

  const measure = useCallback(() => {
    const list = listRef.current
    const scroller = scrollElement.current
    if (!list || !scroller) return
    const listTop = list.getBoundingClientRect().top
    const scrollerTop = scroller.getBoundingClientRect().top
    const margin = Math.round(listTop - scrollerTop + scroller.scrollTop)
    setScrollMargin((current) => (current === margin ? current : margin))
  }, [scrollElement])

  // Content before the rows moves them when it renders anew, as a message appears, or when it
  // changes size without rendering, as a group above folds. A change of size anywhere above
  // resizes one of the rows' ancestors.
  useLayoutEffect(measure)
  useLayoutEffect(() => {
    const scroller = scrollElement.current
    let frame = 0
    const observer = new ResizeObserver(() => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        measure()
      })
    })
    let ancestor = listRef.current?.parentElement ?? null
    while (ancestor && ancestor !== scroller) {
      observer.observe(ancestor)
      ancestor = ancestor.parentElement
    }
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [measure, scrollElement])

  const itemHeight = ITEM_ROW_HEIGHT[density]
  const virtualizer = useVirtualizer({
    count: rows.length,
    // Folding a vault can resize both the rows and the shared viewport.
    useAnimationFrameWithResizeObserver: true,
    getScrollElement: () => scrollElement.current,
    estimateSize: (index) => {
      const type = rows[index]?.type
      if (type === "folder") return 34
      if (type === "vault") return VAULT_ROW_HEIGHT
      return itemHeight
    },
    getItemKey: (index) => {
      const row = rows[index]
      return row ? keyOf(row) : index
    },
    // Keep the native drag source mounted when scrolling through a long tree.
    rangeExtractor: (range) => {
      const indices = defaultRangeExtractor(range)
      if (draggedIndex >= 0 && !indices.includes(draggedIndex)) {
        if (draggedIndex < range.startIndex) indices.unshift(draggedIndex)
        else indices.push(draggedIndex)
      }
      return indices
    },
    overscan: 10,
    scrollMargin,
  })

  // A large branch's parent may already be outside the mounted rows.
  const pendingParent = useRef<{
    index: number
    row: ListRow
    from: Element
  } | null>(null)
  useLayoutEffect(() => {
    const pending = pendingParent.current
    if (!pending) return
    const active = document.activeElement
    if (
      rows[pending.index] !== pending.row ||
      (active !== pending.from && active !== document.body)
    ) {
      pendingParent.current = null
      return
    }
    const button = rowButton(listRef.current, pending.index)
    if (!button) return
    pendingParent.current = null
    button.focus()
  })

  return (
    <ListMenu
      rows={rows}
      folders={folders}
      open={highlight !== null}
      onToggleFolder={folderView?.toggle}
      onToggleVault={onToggleVault}
      onOpenStored={(row) => {
        if (row.type === "trashed") onOpenTrashed?.(row.vault, row.item)
        else onOpenArchived?.(row.vault, row.item)
      }}
      onHighlight={setHighlight}
      onNavigate={onNavigate}
      onChanged={onChanged}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Delegate tree navigation to the mounted rows. */}
      <div
        ref={listRef}
        onKeyDown={(event) => {
          if (
            event.defaultPrevented ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey
          )
            return
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
          const from = event.target
          if (!(from instanceof HTMLElement) || !from.matches("[data-row]"))
            return
          const index = Number(
            from.closest<HTMLElement>("[data-index]")?.dataset.index,
          )
          const next = relatedRow(rows, index, event.key === "ArrowRight")
          if (next === undefined) return
          const row = rows[next]
          if (!row) return
          event.preventDefault()
          const button = rowButton(listRef.current, next)
          if (button) button.focus()
          else {
            pendingParent.current = { index: next, row, from }
            virtualizer.scrollToIndex(next)
          }
        }}
        className="relative"
        style={{ height: virtualizer.getTotalSize() }}
      >
        {folders.unfile &&
          folders.dropArea &&
          createPortal(
            <button
              type="button"
              tabIndex={-1}
              data-unfile=""
              {...folders.target(folders.unfile)}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-muted text-sm font-medium data-[drop-target]:bg-accent-pressed data-[drop-target]:text-brand-ink"
            >
              <FolderMinusIcon className="size-4" />
              {folders.unfile.name}
            </button>,
            folders.dropArea,
          )}
        {folders.confirmation && <ConfirmDialog {...folders.confirmation} />}
        {virtualizer.getVirtualItems().map((item) => {
          const row = rows[item.index]
          if (!row) return null
          const choice =
            (row.type === "login" || row.type === "note") && row.dragKind
              ? selection.forRow(row, item.index)
              : undefined
          const drag =
            choice && "dragKind" in row && row.dragKind
              ? {
                  ...folders.drag(keyOf(row), row.dragKind, choice.items),
                  onClickCapture: choice.select,
                  "aria-pressed": choice.checked,
                }
              : undefined
          return (
            <div
              key={item.key}
              data-index={item.index}
              data-selected={row === highlight || choice?.checked || undefined}
              data-dragging={
                item.index === draggedIndex ||
                (folders.dragCount > 1 && choice?.checked) ||
                undefined
              }
              data-branch={"branchKey" in row ? row.branchKey : undefined}
              ref={virtualizer.measureElement}
              className="absolute top-0 left-0 w-full px-2 pb-0.5 data-selected:[&>*]:bg-accent-pressed data-dragging:opacity-45 data-dragging:[&>div]:bg-transparent!"
              style={{
                transform: `translateY(${item.start - scrollMargin}px)`,
                paddingInlineStart:
                  "depth" in row && row.depth
                    ? 8 + Math.min(row.depth, 5) * 16
                    : undefined,
              }}
            >
              {row.type === "folder" && folderView && (
                <FolderHeading
                  row={row}
                  drop={folders.target(row)}
                  onToggle={folderView.toggle}
                />
              )}
              {row.type === "vault" && (
                <div className="flex h-7 items-center gap-0.5">
                  <button
                    type="button"
                    id={`${listId}-vault-${row.vault.id}`}
                    title={vaultLabel(row.vault)}
                    aria-label={vaultLabel(row.vault)}
                    aria-expanded={row.open}
                    onClick={() => onToggleVault?.(row.vault.id)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch rounded-md px-1.5 text-left text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <BrandIcon kind={row.vault.kind} className="size-3.5" />
                    <span className="min-w-0 truncate">
                      {vaultLabel(row.vault)}
                    </span>
                  </button>
                  <span className="px-1 text-xs text-muted-foreground tabular-nums">
                    {row.count}
                  </span>
                  {lockEach && (
                    <LockVaultButton vault={row.vault} onLocked={onChanged} />
                  )}
                  <FoldToggle
                    open={row.open}
                    htmlFor={`${listId}-vault-${row.vault.id}`}
                  />
                </div>
              )}
              {row.type === "login" && (
                <LoginRow
                  drag={drag}
                  vault={row.vault}
                  login={row.login}
                  density={density}
                  nameFirst={nameFirst}
                  onOpen={() => onOpenLogin(row.vault, row.login)}
                />
              )}
              {row.type === "trashed" && (
                <TrashedRow
                  vault={row.vault}
                  item={row.item}
                  density={density}
                  onOpen={() => onOpenTrashed?.(row.vault, row.item)}
                  onChanged={() => onChanged?.()}
                />
              )}
              {row.type === "archived" && (
                <ArchivedRow
                  vault={row.vault}
                  item={row.item}
                  density={density}
                  onOpen={() => onOpenArchived?.(row.vault, row.item)}
                  onChanged={() => onChanged?.()}
                />
              )}
              {row.type === "note" && (
                <NoteRow
                  drag={drag}
                  vault={row.vault}
                  note={row.note}
                  density={density}
                  onOpen={() => onOpenNote(row.vault, row.note)}
                />
              )}
            </div>
          )
        })}
      </div>
    </ListMenu>
  )
}

/**
 * The list under one provider that can list its vaults whole, while nothing is searched: the site's
 * items, or every item, every login or every note sorted by name, as the filter on top says.
 */
export function ItemBrowser({
  vaults,
  folderView,
  accountPicker,
  filters,
  search = "",
  host,
  siteItemCount,
  filter,
  onChoose,
  site,
  density,
  scrollElement,
  lockEach,
  onNavigate,
  onOpenLogin,
  onOpenNote,
  onOpenTrashed,
  onOpenArchived,
  onChanged,
}: {
  vaults: readonly VaultView[]
  folderView: FolderView
  accountPicker?: ReactNode
  /** The vaults before search narrowing, so kind filters stay offered while searching. */
  filters: ItemFilter[]
  search?: string
  /** The page's host; the filter offers the site's items only when there is one and nothing is searched. */
  host: string | null
  siteItemCount: number
  /** The filter the user chose; until there is one, the site's items if it has any, else every item. */
  filter: ItemFilter
  onChoose: (filter: ItemFilter) => void
  /** The site's items, shown while the filter is on them. */
  site: ReactNode
  density: Settings["density"]
  scrollElement: RefObject<HTMLDivElement | null>
  /** Gives each account a lock of its own, for when more than one vault is unlocked. */
  lockEach: boolean
  onNavigate?: (view: View) => void
  onOpenLogin: (vault: VaultView, login: LoginSummary) => void
  onOpenNote: (vault: VaultView, note: NoteSummary) => void
  onOpenTrashed: (vault: VaultView, item: TrashedItem) => void
  onOpenArchived: (vault: VaultView, item: ArchivedItem) => void
  /** Something in the vaults changed from the list, as a restore from the trash. */
  onChanged: () => void
}) {
  const offersSite = filters.includes("site")
  const [savedFolds, setFoldedVaults] = useState(savedFoldedVaults)
  const [searchFolds, setSearchFolds] = useState<ReadonlySet<string>>(new Set())
  const foldedVaults = search ? searchFolds : savedFolds
  const filterContext = useContext(GroupFilterContext)
  const groupFilters = filterContext?.filters
  const folders = vaults.some(
    (vault) => vault.kind === "bitwarden" && vault.groups?.folders.length,
  )
  const collections = vaults.some(
    (vault) => vault.kind === "bitwarden" && vault.groups?.collections.length,
  )
  const headings =
    vaults.length > 1 || Boolean(accountPicker && !groupFilters?.accountId)
  const filtered =
    !headings &&
    vaults.some((vault) =>
      isFiltering(validFilter(vault, groupFilters?.choices[vault.id])),
    )
  const canShowTree =
    filter !== "site" && !search && !filtered && (folders || collections)
  const byCollection = collections && folderView.layout === "collections"
  const foldedFolders =
    canShowTree && (byCollection || (folders && folderView.layout === "tree"))
      ? folderView.folded
      : undefined
  const { rows, itemCount } = useMemo(
    () =>
      filter === "site"
        ? { rows: [], itemCount: siteItemCount }
        : rowsOf(
            vaults,
            filter,
            foldedVaults,
            foldedFolders,
            byCollection,
            headings,
          ),
    [
      vaults,
      filter,
      foldedVaults,
      siteItemCount,
      headings,
      foldedFolders,
      byCollection,
    ],
  )
  useResultAnnouncement(search, itemCount)
  // One account's list has no heading of its own, so its group filter sits in the list's header.
  // The site's few logins need none.
  const onlyVault = filter !== "site" && !headings ? vaults[0] : undefined
  const toggleVault = (vaultId: string) => {
    const next = new Set(foldedVaults)
    if (next.has(vaultId)) next.delete(vaultId)
    else next.add(vaultId)
    if (search) return setSearchFolds(next)
    setFoldedVaults(next)
    localStorage.setItem(FOLDED_VAULTS_KEY, JSON.stringify([...next]))
  }
  // Widen one scope at a time, preserving the query. Never mix trash or archive into live items.
  const widen = () => {
    if (filtered)
      return {
        label: t("popup.main.filter.resetLocation"),
        run: () =>
          filterContext?.onChange(scopedFilters(groupFilters?.accountId)),
      }
    if (filter === "notes" || filter === "favorites" || filter === "logins")
      return {
        label: t("popup.main.filter.showAllItems"),
        run: () => onChoose("all"),
      }
    if (search && accountPicker && groupFilters?.accountId)
      return {
        label: t("popup.main.filter.searchAccounts"),
        run: () => filterContext?.onChange(scopedFilters()),
      }
    return undefined
  }
  const recovery = itemCount === 0 ? widen() : undefined
  const listedItems =
    itemCount === 0 ? (
      <div className="flex flex-col items-center gap-3 px-6 py-16 text-center text-sm text-muted-foreground">
        <SearchXIcon aria-hidden="true" className="size-6" />
        <p className="[overflow-wrap:anywhere]">
          {search
            ? t("popup.main.noResults", { query: search })
            : t("popup.main.noItems")}
        </p>
        {recovery && (
          <Button size="sm" variant="outline" onClick={recovery.run}>
            {recovery.label}
          </Button>
        )}
      </div>
    ) : (
      <VirtualRows
        rows={rows}
        density={density}
        scrollElement={scrollElement}
        nameFirst
        lockEach={lockEach}
        onToggleVault={toggleVault}
        folderView={folderView}
        onNavigate={onNavigate}
        onOpenLogin={onOpenLogin}
        onOpenNote={onOpenNote}
        onOpenTrashed={onOpenTrashed}
        onOpenArchived={onOpenArchived}
        onChanged={onChanged}
      />
    )

  return (
    <section>
      <ItemFilterHeader
        accountPicker={accountPicker}
        viewSwitch={
          canShowTree && (
            <ViewSwitch
              view={folderView}
              setCollapsed={(collapse) => {
                const all = rowsOf(
                  vaults,
                  filter,
                  foldedVaults,
                  new Set(),
                  byCollection,
                  headings,
                )
                folderView.setBranches(
                  all.rows.flatMap((row) =>
                    row.type === "folder" && !row.empty ? [row.key] : [],
                  ),
                  collapse,
                )
                if (scrollElement.current) scrollElement.current.scrollTop = 0
              }}
              folders={folders}
              collections={collections}
            />
          )
        }
        filters={filters}
        filter={filter}
        host={host}
        itemCount={itemCount}
        onlyVault={onlyVault}
        offersSite={offersSite}
        lockEach={lockEach}
        onChoose={onChoose}
        onChanged={onChanged}
      />
      {onlyVault && (
        <div className="px-3">
          <GroupFilterBar vaultId={onlyVault.id} />
        </div>
      )}
      {filter === "site" ? site : listedItems}
    </section>
  )
}

function ItemFilterHeader({
  accountPicker,
  viewSwitch,
  filters,
  filter,
  host,
  itemCount,
  onlyVault,
  offersSite,
  lockEach,
  onChoose,
  onChanged,
}: {
  accountPicker?: ReactNode
  viewSwitch?: ReactNode
  filters: readonly ItemFilter[]
  filter: ItemFilter
  host: string | null
  itemCount: number
  onlyVault: VaultView | undefined
  offersSite: boolean
  lockEach: boolean
  onChoose: (filter: ItemFilter) => void
  onChanged: () => void
}) {
  const labelOf = (value: ItemFilter) =>
    value === "site"
      ? t("popup.main.currentSite", { host: host ?? "" })
      : t(KIND_LABELS[value])

  const onSite = filter === "site"
  const filterTitle =
    filter === "all" ? t("popup.main.allItems") : labelOf(filter)
  const count = (
    <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
      ({itemCount})
    </span>
  )

  return (
    <div
      className="flex min-h-12 items-center gap-1.5 px-4 py-2 data-multiple:[&>:first-child]:max-w-[44%] data-multiple:[&>:first-child]:shrink-0"
      data-multiple={accountPicker ? "" : undefined}
    >
      {filters.length > 1 ? (
        <Select
          value={filter}
          onValueChange={(value) => {
            if (value) onChoose(value)
          }}
          items={filters.map((value) => ({ value, label: labelOf(value) }))}
        >
          <SelectTrigger
            className="min-w-0 gap-2 border-transparent bg-transparent px-0 text-base font-semibold tracking-tight hover:text-brand-ink max-[370px]:gap-1 max-[370px]:text-sm dark:bg-transparent dark:hover:bg-transparent"
            title={labelOf(filter)}
            aria-label={t("popup.main.itemFilter")}
          >
            {onSite && host && (
              <SiteIcon host={host} className="size-6 rounded-md" />
            )}
            <SelectValue className="min-w-0">
              <span className="truncate">{onSite ? host : filterTitle}</span>
              {count}
            </SelectValue>
          </SelectTrigger>
          {/* As wide as the longest choice, which can be wider than the chosen one on the trigger. */}
          <SelectContent
            align="start"
            className="w-auto max-w-(--available-width)"
          >
            <SelectGroup>
              {filters.map((value) => (
                <SelectItem key={value} value={value}>
                  {/* A long host would run past the popup's edge, as the item's text never shrinks. */}
                  <span className="max-w-64 truncate">{labelOf(value)}</span>
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      ) : (
        <h2 className="flex min-w-0 items-center gap-1.5 text-base font-semibold tracking-tight">
          <span className="truncate">{t("popup.main.allItems")}</span>
          {count}
        </h2>
      )}
      <span className="ml-auto flex min-w-0 items-center gap-1">
        {accountPicker}
        {onlyVault && (
          <GroupFilterButton
            vaultId={onlyVault.id}
            compact={Boolean(accountPicker)}
          />
        )}
        {offersSite && !accountPicker && (
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0 gap-1 px-1 text-sm text-muted-foreground hover:text-brand-ink"
            title={onSite ? t("popup.main.allItems") : labelOf("site")}
            onClick={() => onChoose(onSite ? "all" : "site")}
          >
            {!onSite && <ArrowLeftIcon className="max-[370px]:hidden" />}
            {t(onSite ? "popup.main.allItems" : "popup.main.thisSite")}
            {onSite && <ArrowRightIcon />}
          </Button>
        )}
        {viewSwitch}
        {onlyVault && lockEach && !accountPicker && (
          <LockVaultButton vault={onlyVault} onLocked={onChanged} />
        )}
      </span>
    </div>
  )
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
  offered: ItemFilter[],
  siteHasItems: boolean,
): ItemFilter {
  if (chosen && offered.includes(chosen)) return chosen
  return siteHasItems ? "site" : "all"
}
