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
import { cn } from "@/lib/utils"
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
  if (item === null) return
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
  focusSearch,
  density,
  query,
  onQuery,
  place,
  onNavigate,
}: {
  focusSearch?: boolean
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
  const { loading, anyVaultReady, hasReadyBitwarden, listReady } = lists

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
  useLayoutEffect(() => {
    if (focusSearch) searchRef.current?.focus()
  }, [focusSearch])
  const listRef = useRef<HTMLDivElement>(null)
  /** The rows' buttons that open a login, in list order; arrow keys move between them. */
  const rowButtons = () => [
    ...(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-row]") ??
      []),
  ]

  // The virtual list also mounts rows above the viewport. Do not open one out of sight.
  function firstVisibleRow() {
    const viewport = listRef.current?.getBoundingClientRect()
    const rows = rowButtons()
    if (!viewport?.height) return rows[0]
    return rows.find((button) => {
      const rect = button.getBoundingClientRect()
      return rect.bottom > viewport.top && rect.top < viewport.bottom
    })
  }

  const foldSiteVault = (vaultId: string, open: boolean) => {
    const next = new Set(foldedSiteVaults)
    if (open) next.delete(vaultId)
    else next.add(vaultId)
    setFoldedSiteVaults(next)
  }
  const { busy: syncing, run: runSync } = useAction()
  const [syncConfirmed, showSyncResult] =
    useTransientValue<boolean>(COPIED_FEEDBACK_MS)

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

  // Restore only once the destination has mounted its rows and has a scrollable height.
  const restoreScroll = useRef(true)
  useLayoutEffect(() => {
    if (!listReady || !restoreScroll.current || !listRef.current) return
    restoreScroll.current = false
    listRef.current.scrollTop = place.scrollTop
  })

  function rememberPosition() {
    if (!listReady) return
    place.tabScroll ??= {}
    place.tabScroll[tab] = {
      itemFilter,
      groupFilters,
      scrollTop: listRef.current?.scrollTop ?? place.scrollTop,
    }
  }

  function restorePosition(next: ProviderTab) {
    const saved = place.tabScroll?.[next]
    // Only the library's position depends on the selected account, folder and item kind.
    const sameScope =
      (lists.tabsShown && next !== "bitwarden") ||
      (saved?.itemFilter === itemFilter && saved.groupFilters === groupFilters)
    place.scrollTop = saved && sameScope ? saved.scrollTop : 0
    restoreScroll.current = true
  }

  // A fast Enter or Down can arrive before the search reply or the virtual rows.
  const pendingRow = useRef<{
    action: "focus" | "click"
    source: Element | null
  } | null>(null)
  const cancelPendingRow = () => {
    pendingRow.current = null
  }
  const firstRow = (action: "focus" | "click") => {
    if (listReady) {
      activateRow(firstVisibleRow(), action)
    } else if (!lists.failed)
      pendingRow.current = { action, source: document.activeElement }
  }

  // On return, restore focus to the opened item. A shortcut typed while waiting
  // for results takes precedence only while the initiating control still has focus.
  // biome-ignore lint/correctness/useExhaustiveDependencies: rowButtons reads the list as drawn.
  useEffect(() => {
    if (lists.failed || !anyVaultReady) pendingRow.current = null
    if (!listReady || (!pendingRow.current && !place.openedItem)) return
    let frames = 0
    let request = 0
    const reachRow = () => {
      const pending = pendingRow.current
      const action = pending?.action ?? null
      if (pending && document.activeElement !== pending.source) {
        pendingRow.current = null
        return
      }
      if (!action && !place.openedItem) return
      const row = action
        ? firstVisibleRow()
        : targetRow(rowButtons(), place.openedItem, place.openedBranch)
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

  function switchTab(next: ProviderTab) {
    if (tab === next) return
    cancelPendingRow()
    place.openedItem = null
    if (!query.trim()) {
      rememberPosition()
      restorePosition(next)
    } else {
      place.scrollTop = 0
      restoreScroll.current = true
    }
    changeTab(next)
  }

  const changeQuery = (next: string) => {
    // A search typed meanwhile keeps the focus in the search box.
    cancelPendingRow()
    place.openedItem = null
    if (!query.trim() && next.trim()) rememberPosition()
    if (query.trim() && !next.trim()) restorePosition(tab)
    else if (query.trim() !== next.trim()) {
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
        account={lists.account}
        onRecent={() => onNavigate({ name: "recent" })}
        host={lists.page?.host}
        vaults={lists.vaults}
        onLocked={lists.load}
        syncShown={hasReadyBitwarden}
        syncing={syncing}
        synced={Boolean(syncConfirmed) && !syncing}
        onSync={() => void syncAll()}
        onLockAll={() => void lockAll()}
      />
      {lists.page?.paused && (
        <div className="mx-4 mb-2 flex items-center justify-between gap-2 text-sm">
          <span className="truncate">
            {t("options.sites.paused")} · {lists.page.host}
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              if (lists.page)
                void callBackground("popup.resume", {
                  host: lists.page.host,
                }).catch(notifyError)
            }}
          >
            {t("options.sites.resume")}
          </Button>
        </div>
      )}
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
            onValueChange={(value) => switchTab(value as ProviderTab)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" && !event.defaultPrevented) {
                event.preventDefault()
                firstRow("focus")
              }
            }}
          >
            <TabsList className="w-full">
              <TabsTrigger value="all">
                {t(lists.search ? "popup.main.all" : "popup.main.thisSite")}
              </TabsTrigger>
              {PROVIDER_KINDS.map((kind) => (
                <TabsTrigger
                  key={kind}
                  value={kind}
                  onPointerDown={(event) => {
                    if (kind === "bitwarden" && event.button === 0)
                      lists.prepareLibrary()
                  }}
                  title={
                    kind === "apple" &&
                    lists.activeTab === kind &&
                    listReady &&
                    lists.shownReady
                      ? `${providerName(kind)} (${lists.siteItemCount})`
                      : undefined
                  }
                >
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
          if (listReady) place.scrollTop = event.currentTarget.scrollTop
        }}
        onScrollEnd={() => {
          // App also saves on pagehide and navigation, including mid-scroll.
          if (listReady && !isPoppedOut)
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
          onChooseItemFilter={(filter) => {
            if (listRef.current) listRef.current.scrollTop = 0
            place.scrollTop = 0
            chooseItemFilter(filter)
          }}
          onGroupFiltersChange={changeGroupFilters}
          onNavigate={openFromList}
        />
      </div>
      <footer className="relative flex shrink-0 flex-wrap items-center gap-1 border-t bg-background px-3 py-3 max-[370px]:gap-0 max-[370px]:px-2 max-[370px]:[&>button]:px-2">
        <Button
          variant="ghost"
          className={cn(
            "px-2 text-[13px] text-foreground/85 transition-colors hover:text-foreground last-of-type:grow",
            // Reserve the footer height until we know whether Generator stands alone.
            loading && !lists.failed && "invisible",
          )}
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
        {anyVaultReady && (
          <Button
            className="ml-auto text-[13px]"
            disabled={Boolean(
              lists.account && lists.account.status !== "ready",
            )}
            onClick={addItem}
          >
            <PlusIcon />
            {t("popup.main.add")}
          </Button>
        )}
        <div
          ref={folderView.dropArea}
          className="absolute inset-0 flex bg-background px-3 py-2 empty:hidden"
        />
      </footer>
    </div>
  )
}
