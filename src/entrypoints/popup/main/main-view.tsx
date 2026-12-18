import { PlusIcon, ShieldCheckIcon, WandSparklesIcon } from "lucide-react"
import { useEffect, useLayoutEffect, useRef } from "react"
import { callBackground } from "@/background/api"
import { announce } from "@/components/keyward/announcer"
import { BrandIcon, providerName } from "@/components/keyward/brand-icon"
import { notifyError } from "@/components/keyward/notify"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useAction } from "@/hooks/use-action"
import {
  COPIED_FEEDBACK_MS,
  useTransientValue,
} from "@/hooks/use-transient-value"
import { t } from "@/lib/i18n"
import { PROVIDER_KINDS } from "@/lib/providers/types"
import type { Settings } from "@/lib/settings"
import { hasOpenPopupLayer } from "../open-layer"
import { isPoppedOut } from "../pop-out"
import { clearViewCache, saveNavigationState } from "../view-cache"
import type { View } from "../views"
import { useFolderView } from "./folder-view"
import { NO_FOLDER, validFilter } from "./group-filter"
import { ListArea } from "./list-area"
import { type ListPlace, listedItemKey, usePlaceState } from "./list-place"
import type { ProviderTab } from "./lists"
import { MainHeader } from "./main-header"
import { SearchBar } from "./search-bar"
import { useMainLists } from "./use-main-lists"

/** How many frames the list may take to draw the row that gets the focus back. */
const RETURN_FOCUS_FRAMES = 10

function branchOf(element: Element | null) {
  return element?.closest<HTMLElement>("[data-branch]")?.dataset.branch
}
function targetRow(
  rows: HTMLButtonElement[],
  item: string | null,
  branch?: string,
) {
  if (item === null) return rows[0]
  const matches = rows.filter((button) => button.dataset.row === item)
  return matches.find((button) => branchOf(button) === branch) ?? matches[0]
}

function activateRow(
  row: HTMLButtonElement | undefined,
  action: "click" | "focus" | null,
) {
  if (action === "click") row?.click()
  else row?.focus()
}

/** The item a view opened from the list shows, whose row takes the focus back on return. */
function openedItemOf(view: View): string | null {
  if (
    view.name === "detail" ||
    view.name === "edit" ||
    view.name === "editCredentials"
  )
    return listedItemKey(view.vault.id, view.login.id)
  if (view.name === "note" || view.name === "editNote")
    return listedItemKey(view.vault.id, view.note.id)
  return null
}

/** The page's logins, or the search results, under the search box and the provider tabs. */
export function MainView({
  density,
  query,
  onQuery,
  place,
  onNavigate,
}: {
  density: Settings["density"]
  /** Searches the whole vault while not empty; the page's logins show otherwise. */
  query: string
  onQuery: (query: string) => void
  place: ListPlace
  onNavigate: (view: View) => void
}) {
  const [tab, changeTab] = usePlaceState(place, "tab")
  const [itemFilter, chooseItemFilter] = usePlaceState(place, "itemFilter")
  const [foldedSiteVaults, setFoldedSiteVaults] = usePlaceState(
    place,
    "foldedSiteVaults",
  )
  const [groupFilters, changeGroupFilters] = usePlaceState(
    place,
    "groupFilters",
  )
  const folderView = useFolderView(place)
  const lists = useMainLists({ query, tab, groupFilters, itemFilter })
  const { loading, anyVaultReady, listReady } = lists

  const addItem = () => {
    const browsing = lists.browsable && lists.filter !== "site"
    const vault =
      browsing && lists.filterable.length === 1
        ? lists.filterable[0]
        : undefined
    // A folder is private to one account. Sharing with an organization always needs an explicit choice.
    const folder =
      vault && validFilter(vault, lists.activeFilters.choices[vault.id]).folder
    const folderId = folder && folder !== NO_FOLDER ? folder : undefined
    onNavigate({
      name: "add",
      vaultId: lists.account?.id ?? (folderId ? vault?.id : undefined),
      folderId,
      startWithNote: browsing && lists.filter === "notes",
    })
  }

  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  /** The rows' buttons that open a login, in list order; arrow keys move between them. */
  const rowButtons = () => [
    ...(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-row]") ??
      []),
  ]

  const foldSiteVault = (vaultId: string, open: boolean) => {
    const next = new Set(foldedSiteVaults)
    if (open) next.delete(vaultId)
    else next.add(vaultId)
    setFoldedSiteVaults(next)
  }
  const { busy: syncing, run: runSync } = useAction()
  const [syncConfirmed, showSyncResult] =
    useTransientValue<boolean>(COPIED_FEEDBACK_MS)
  const hasReadyBitwarden = lists.vaults.some(
    (vault) => vault.kind === "bitwarden" && vault.status === "ready",
  )

  // The lists load again after a failed sync too, as some accounts may have synced.
  const syncAll = async () => {
    const synced = await runSync(async () => {
      try {
        await callBackground("popup.syncAll", null)
      } finally {
        lists.load()
      }
    })
    showSyncResult(synced)
    if (synced) announce(t("popup.main.synced"))
  }

  const lockAll = async () => {
    try {
      await callBackground("popup.lockAll", null)
      await clearViewCache()
    } catch (error) {
      notifyError(error)
    }
    lists.load()
  }

  useEffect(() => {
    if (!loading && !anyVaultReady && query) onQuery("")
  }, [loading, anyVaultReady, query, onQuery])

  // Restore only after the full list replaces the (often much shorter) search results.
  const scrollRestored = useRef(false)
  useLayoutEffect(() => {
    if (!listReady) return
    const before = !query.trim() && place.beforeSearch
    if (before) {
      delete place.beforeSearch
      if (
        before.tab === tab &&
        before.itemFilter === itemFilter &&
        before.groupFilters === groupFilters
      )
        place.scrollTop = before.scrollTop
    } else if (scrollRestored.current) return
    scrollRestored.current = true
    if (listRef.current) listRef.current.scrollTop = place.scrollTop
  }, [listReady, place, query, tab, itemFilter, groupFilters])

  // A fast Enter or Down can arrive before the search reply or the virtual rows.
  const pendingRow = useRef<"focus" | "click" | null>(null)
  const cancelPendingRow = () => {
    pendingRow.current = null
  }
  const firstRow = (action: "focus" | "click") => {
    if (listReady) {
      activateRow(rowButtons()[0], action)
    } else if (!lists.failed) pendingRow.current = action
  }

  // On return, restore focus to the opened item. A shortcut typed while waiting
  // for results takes precedence, but only while the search box still has focus.
  // biome-ignore lint/correctness/useExhaustiveDependencies: rowButtons reads the list as drawn.
  useEffect(() => {
    if (lists.failed || !anyVaultReady) pendingRow.current = null
    if (!listReady || (!pendingRow.current && !place.openedItem)) return
    let frames = 0
    let request = 0
    const reachRow = () => {
      const action = pendingRow.current
      if (action && document.activeElement !== searchRef.current) {
        pendingRow.current = null
        return
      }
      if (!action && !place.openedItem) return
      const row = targetRow(
        rowButtons(),
        action ? null : place.openedItem,
        place.openedBranch,
      )
      frames += 1
      if (!row && frames < RETURN_FOCUS_FRAMES) {
        request = requestAnimationFrame(reachRow)
        return
      }
      pendingRow.current = null
      place.openedItem = null
      activateRow(row, action)
    }
    reachRow()
    return () => cancelAnimationFrame(request)
  }, [listReady, lists.failed, anyVaultReady, place])

  const openFromList = (next: View) => {
    place.openedItem = openedItemOf(next)
    place.openedBranch = branchOf(document.activeElement)
    onNavigate(next)
  }
  const changeQuery = (next: string) => {
    // A search typed meanwhile keeps the focus in the search box.
    cancelPendingRow()
    place.openedItem = null
    if (!query.trim() && next.trim()) {
      place.beforeSearch = {
        tab,
        itemFilter,
        groupFilters,
        scrollTop: listRef.current?.scrollTop ?? place.scrollTop,
      }
    }
    if (query.trim() !== next.trim()) {
      place.scrollTop = 0
      if (listRef.current) listRef.current.scrollTop = 0
    }
    onQuery(next)
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: The main list and toolbar share search shortcuts.
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if (
          (event.key !== "/" && event.key !== "Escape") ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          hasOpenPopupLayer()
        )
          return
        if (
          event.key === "/" &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          searchRef.current &&
          event.target instanceof HTMLElement &&
          !event.target.closest("input, textarea, [contenteditable]")
        ) {
          event.preventDefault()
          searchRef.current.focus()
          searchRef.current.select()
        }
        if (event.key === "Escape" && query) {
          event.preventDefault()
          changeQuery("")
          searchRef.current?.focus()
        }
      }}
    >
      <MainHeader
        syncShown={hasReadyBitwarden}
        syncing={syncing}
        synced={Boolean(syncConfirmed) && !syncing}
        lockShown={loading || lists.vaults.length > 0}
        lockEnabled={anyVaultReady}
        onSync={() => void syncAll()}
        onLockAll={() => void lockAll()}
      />
      {(loading || anyVaultReady) && (
        <SearchBar
          websiteOnly={
            lists.activeTab === "apple" ||
            (lists.vaults.length > 0 &&
              lists.vaults.every((vault) => vault.kind === "apple"))
          }
          query={query}
          onQuery={changeQuery}
          inputRef={searchRef}
          onBlur={cancelPendingRow}
          onFocusFirstRow={() => firstRow("focus")}
          onOpenFirstRow={() => firstRow("click")}
        />
      )}
      {lists.tabsShown && (
        <div className="px-4 pb-1.5">
          <Tabs
            value={tab}
            onValueChange={(value) => changeTab(value as ProviderTab)}
          >
            <TabsList className="w-full">
              <TabsTrigger value="all">
                {t(lists.search ? "popup.main.all" : "popup.main.thisSite")}
              </TabsTrigger>
              {PROVIDER_KINDS.map((kind) => (
                <TabsTrigger key={kind} value={kind}>
                  <BrandIcon kind={kind} />
                  {providerName(kind)}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      )}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the rows' buttons, which take the focus. */}
      <div
        ref={listRef}
        className="min-h-0 flex-1 overflow-y-auto pb-2"
        onScroll={(event) => {
          place.scrollTop = event.currentTarget.scrollTop
          if (!isPoppedOut)
            void saveNavigationState({ name: "main" }, query, place)
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
          const buttons = rowButtons()
          const index = buttons.indexOf(event.target as HTMLButtonElement)
          if (index < 0) return
          event.preventDefault()
          const next = index + (event.key === "ArrowDown" ? 1 : -1)
          if (next < 0) searchRef.current?.focus()
          else buttons[Math.min(next, buttons.length - 1)]?.focus()
        }}
      >
        <ListArea
          lists={lists}
          folderView={folderView}
          density={density}
          scrollElement={listRef}
          foldedSiteVaults={foldedSiteVaults}
          onFoldSiteVault={foldSiteVault}
          onChooseItemFilter={chooseItemFilter}
          onGroupFiltersChange={changeGroupFilters}
          onNavigate={openFromList}
        />
      </div>
      <footer className="relative flex shrink-0 flex-wrap items-center gap-1 border-t bg-background px-3 py-3 max-[370px]:gap-0 max-[370px]:px-2 max-[370px]:[&>button]:px-2">
        <Button
          variant="ghost"
          className="px-2 text-[13px] text-foreground/85 hover:text-foreground"
          onClick={() => onNavigate({ name: "generator" })}
        >
          <WandSparklesIcon className="max-[370px]:hidden" />
          {t("popup.generator.title")}
        </Button>
        {hasReadyBitwarden && (
          <Button
            variant="ghost"
            className="px-2 text-[13px] text-foreground/85 hover:text-foreground"
            onClick={() => onNavigate({ name: "security" })}
          >
            <ShieldCheckIcon className="max-[370px]:hidden" />
            {t("popup.security.title")}
          </Button>
        )}
        <Button
          className="ml-auto text-[13px]"
          disabled={
            !anyVaultReady ||
            Boolean(lists.account && lists.account.status !== "ready")
          }
          onClick={addItem}
        >
          <PlusIcon />
          {t("popup.main.add")}
        </Button>
        <div
          ref={folderView.dropArea}
          className="absolute inset-0 flex bg-background px-3 py-2 empty:hidden"
        />
      </footer>
    </div>
  )
}
