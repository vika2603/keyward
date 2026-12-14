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
import { clearViewCache, saveNavigationState } from "../view-cache"
import type { View } from "../views"
import { ListArea } from "./list-area"
import { type ListPlace, listedItemKey, usePlaceState } from "./list-place"
import type { ProviderTab } from "./lists"
import { MainHeader } from "./main-header"
import { SearchBar } from "./search-bar"
import { useMainLists } from "./use-main-lists"

/** How many frames the list may take to draw the row that gets the focus back. */
const RETURN_FOCUS_FRAMES = 10

/** The item a view opened from the list shows, whose row takes the focus back on return. */
function openedItemOf(view: View): string | null {
  if (view.name === "detail") return listedItemKey(view.vault.id, view.login.id)
  if (view.name === "note") return listedItemKey(view.vault.id, view.note.id)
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
  const lists = useMainLists({ query, tab, groupFilters })
  const { loading, anyVaultReady, listReady } = lists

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

  // Once the list is drawn the first time, it scrolls back to where it was left.
  const scrollRestored = useRef(false)
  useLayoutEffect(() => {
    if (!listReady || scrollRestored.current) return
    scrollRestored.current = true
    if (listRef.current) listRef.current.scrollTop = place.scrollTop
  }, [listReady, place])

  // Coming back from an item, its row takes the focus from the search box. The rows are drawn as
  // the list scrolls to its place, which can take a frame or two.
  // biome-ignore lint/correctness/useExhaustiveDependencies: rowButtons reads the list as drawn.
  useEffect(() => {
    if (!listReady || !place.openedItem) return
    const opened = place.openedItem
    let frames = 0
    let request = 0
    const focusRow = () => {
      const row = rowButtons().find((button) => button.dataset.row === opened)
      frames += 1
      if (!row && frames < RETURN_FOCUS_FRAMES) {
        request = requestAnimationFrame(focusRow)
        return
      }
      place.openedItem = null
      row?.focus()
    }
    focusRow()
    return () => cancelAnimationFrame(request)
  }, [listReady, place])

  const openFromList = (next: View) => {
    place.openedItem = openedItemOf(next)
    onNavigate(next)
  }
  const changeQuery = (next: string) => {
    // A search typed meanwhile keeps the focus in the search box.
    place.openedItem = null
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
          onQuery("")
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
          query={query}
          onQuery={changeQuery}
          inputRef={searchRef}
          onFocusFirstRow={() => rowButtons()[0]?.focus()}
          onOpenFirstRow={() => rowButtons()[0]?.click()}
        />
      )}
      {lists.tabsShown && (
        <div className="px-4 pb-1.5">
          <Tabs
            value={tab}
            onValueChange={(value) => changeTab(value as ProviderTab)}
          >
            <TabsList className="w-full">
              <TabsTrigger value="all">{t("popup.main.all")}</TabsTrigger>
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
          density={density}
          scrollElement={listRef}
          foldedSiteVaults={foldedSiteVaults}
          onFoldSiteVault={foldSiteVault}
          itemFilter={itemFilter}
          onChooseItemFilter={chooseItemFilter}
          groupFilters={groupFilters}
          onGroupFiltersChange={changeGroupFilters}
          onNavigate={openFromList}
        />
      </div>
      <footer className="flex shrink-0 flex-wrap items-center gap-1 border-t bg-background px-3 py-3">
        <Button
          variant="ghost"
          className="px-2 text-[13px] text-foreground/85 hover:text-foreground"
          onClick={() => onNavigate({ name: "generator" })}
        >
          <WandSparklesIcon />
          {t("popup.generator.title")}
        </Button>
        {hasReadyBitwarden && (
          <Button
            variant="ghost"
            className="px-2 text-[13px] text-foreground/85 hover:text-foreground"
            onClick={() => onNavigate({ name: "security" })}
          >
            <ShieldCheckIcon />
            {t("popup.security.title")}
          </Button>
        )}
        <Button
          className="ml-auto text-[13px] disabled:bg-muted disabled:text-muted-foreground disabled:opacity-75 disabled:shadow-none"
          disabled={!loading && !anyVaultReady}
          onClick={() => onNavigate({ name: "add" })}
        >
          <PlusIcon />
          {t("popup.main.add")}
        </Button>
      </footer>
    </div>
  )
}
