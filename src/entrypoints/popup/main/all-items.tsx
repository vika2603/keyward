import { ArrowLeftIcon, ArrowRightIcon, SearchXIcon } from "lucide-react"
import {
  type ReactNode,
  type RefObject,
  useContext,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useState,
} from "react"
import type { VaultView } from "@/background/api"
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
import { RECORD_KINDS } from "@/lib/vault-record"
import { PanelSelection } from "../navigation-context"
import type { View } from "../views"
import { FolderActions, type FolderView } from "./folder-view"
import {
  GroupFilterBar,
  GroupFilterButton,
  GroupFilterContext,
  isFiltering,
  scopedFilters,
  validFilter,
} from "./group-filter"
import { type ItemFilter, type ItemKind, rowsOf } from "./item-list"
import { listedItemKey } from "./list-place"
import { LockVaultButton } from "./lock-vault"
import { useResultAnnouncement } from "./use-result-announcement"
import { VirtualRows } from "./virtual-rows"

const KIND_LABELS: Record<ItemKind, MessageKey> = {
  all: "popup.main.itemKind.all",
  favorites: "popup.main.itemKind.favorites",
  logins: "popup.main.itemKind.logins",
  notes: "popup.main.itemKind.notes",
  card: "popup.record.card",
  identity: "popup.record.identity",
  sshKey: "popup.record.sshKey",
  archive: "popup.main.itemKind.archive",
  trash: "popup.main.itemKind.trash",
}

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

/** Searching can change the visible branches without overwriting the saved layout. */
function useVaultFolds(search: string) {
  const [savedFolds, setFoldedVaults] = useState(savedFoldedVaults)
  const [searchFolds, setSearchFolds] = useState<ReadonlySet<string>>(new Set())
  const foldedVaults = search ? searchFolds : savedFolds
  const toggleVault = (vaultId: string) => {
    const next = new Set(foldedVaults)
    if (next.has(vaultId)) next.delete(vaultId)
    else next.add(vaultId)
    if (search) return setSearchFolds(next)
    setFoldedVaults(next)
    localStorage.setItem(FOLDED_VAULTS_KEY, JSON.stringify([...next]))
  }
  return { foldedVaults, toggleVault }
}

/** Browse site matches or a filtered tree of all items, with one heading per account. */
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
  const { foldedVaults, toggleVault } = useVaultFolds(search)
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
    filter === "all" && !search && !filtered && (folders || collections)
  const byCollection = collections && folderView.byCollection
  const branchOverrides =
    canShowTree && (byCollection || folders) ? folderView.overrides : undefined
  const { rows, itemCount } = useMemo(
    () =>
      filter === "site"
        ? { rows: [], itemCount: siteItemCount }
        : rowsOf(vaults, {
            kind: filter,
            foldedVaults,
            branchOverrides,
            byCollection,
            showHeadings: headings,
          }),
    [
      vaults,
      filter,
      foldedVaults,
      siteItemCount,
      headings,
      branchOverrides,
      byCollection,
    ],
  )
  // Folding a branch or removing its last match also closes that item's detail pane.
  const selected = useContext(PanelSelection)
  const leaveDetail = useEffectEvent(() => onNavigate?.({ name: "main" }))
  useLayoutEffect(() => {
    if (!selected || filter === "site") return
    const visible = rows.some((row) => {
      if (row.type === "folder" || row.type === "vault") return false
      if (row.type === "login")
        return listedItemKey(row.vault.id, row.login.id) === selected
      if (row.type === "note")
        return listedItemKey(row.vault.id, row.note.id) === selected
      return listedItemKey(row.vault.id, row.item.id) === selected
    })
    if (!visible) leaveDetail()
  }, [selected, filter, rows])
  // Open the account and any ancestors only after the refreshed snapshot includes the new ID.
  useLayoutEffect(() => {
    const target = folderView.created
    if (!target || !branchOverrides || byCollection) return
    const vault = vaults.find((v) => v.id === target.vaultId)
    if (!vault?.groups?.folders.some((f) => f.id === target.id)) return
    if (headings && foldedVaults.has(vault.id)) {
      toggleVault(vault.id)
      return
    }
    const branches = rowsOf([vault], {
      kind: "all",
      branchOverrides: "all",
    }).rows.filter((row) => row.type === "folder")
    const created = branches.find((row) => row.folderId === target.id)
    if (!created) return
    const path = branches.filter(
      (row) =>
        (created.key === row.key || created.key.startsWith(`${row.key}/`)) &&
        !branchOverrides.has(row.key),
    )
    if (path.length)
      folderView.setBranches(
        path.map((row) => row.key),
        false,
      )
  }, [
    folderView,
    branchOverrides,
    byCollection,
    vaults,
    headings,
    foldedVaults,
    toggleVault,
  ])
  useResultAnnouncement(search, itemCount)
  // One account's list has no heading of its own, so its group filter sits in the list's header.
  // The site's few logins need none.
  const onlyVault = filter !== "site" && !headings ? vaults[0] : undefined
  // Widen one scope at a time, preserving the query. Never mix trash or archive into live items.
  const widen = () => {
    if (filtered)
      return {
        label: t("popup.main.filter.resetLocation"),
        run: () =>
          filterContext?.onChange(scopedFilters(groupFilters?.accountId)),
      }
    if (
      RECORD_KINDS.some((k) => k === filter) ||
      filter === "notes" ||
      filter === "favorites" ||
      filter === "logins"
    )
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
    itemCount === 0 && !rows.some((row) => row.type === "folder") ? (
      <div className="flex flex-col items-center gap-3 px-6 py-16 text-center text-sm text-muted-foreground">
        <SearchXIcon aria-hidden="true" className="size-6" />
        <p className="[overflow-wrap:anywhere]">
          {search ? t("popup.main.noMatches") : t("popup.main.noItems")}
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
        folderActions={
          canShowTree && (
            <FolderActions
              view={folderView}
              setCollapsed={(collapse) => {
                const all = rowsOf(vaults, {
                  kind: filter,
                  foldedVaults,
                  branchOverrides: "all",
                  byCollection,
                  showHeadings: headings,
                })
                folderView.setBranches(
                  all.rows.flatMap((row) =>
                    row.type === "folder" && !row.empty ? [row.key] : [],
                  ),
                  collapse,
                )
                if (scrollElement.current) scrollElement.current.scrollTop = 0
              }}
              canFold={branchOverrides !== undefined}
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
        <div className="pr-5.5 pl-5">
          <GroupFilterBar vaultId={onlyVault.id} />
        </div>
      )}
      {filter === "site" ? site : listedItems}
    </section>
  )
}

function ItemFilterHeader({
  accountPicker,
  folderActions,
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
  folderActions?: ReactNode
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
      className="flex min-h-12 items-center gap-1.5 py-2 pr-5 pl-6 @max-[320px]/items:pl-4 @max-[320px]/items:pr-3 @max-[320px]/items:flex-wrap data-multiple:[&>:first-child]:max-w-[44%] data-multiple:[&>:first-child]:shrink-0"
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
            className="-ml-px min-w-0 gap-2 border-transparent bg-transparent px-0 text-base font-semibold tracking-tight hover:text-brand-ink @max-[370px]/items:gap-1 @max-[370px]/items:text-sm dark:bg-transparent dark:hover:bg-transparent"
            title={labelOf(filter)}
            aria-label={t("popup.main.itemFilter")}
          >
            <SelectValue>
              <span className="truncate">
                {onSite ? t("popup.main.thisSite") : filterTitle}
              </span>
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
      <span className="ml-auto flex min-w-0 items-center gap-0.5">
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
            className="shrink-0 gap-1 px-1 text-sm text-muted-foreground last:pr-1.5 hover:text-brand-ink"
            title={onSite ? t("popup.main.allItems") : labelOf("site")}
            onClick={() => onChoose(onSite ? "all" : "site")}
          >
            {!onSite && <ArrowLeftIcon className="@max-[370px]/items:hidden" />}
            {t(onSite ? "popup.main.allItems" : "popup.main.thisSite")}
            {onSite && <ArrowRightIcon />}
          </Button>
        )}
        {folderActions}
        {onlyVault && lockEach && !accountPicker && (
          <LockVaultButton
            size="icon-sm"
            vault={onlyVault}
            onLocked={onChanged}
          />
        )}
      </span>
    </div>
  )
}
