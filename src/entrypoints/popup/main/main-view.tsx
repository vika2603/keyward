import {
  HistoryIcon,
  LockIcon,
  type LucideIcon,
  PlusIcon,
  RefreshCwIcon,
  SettingsIcon,
  ShieldCheckIcon,
  WandSparklesIcon,
} from "lucide-react"
import { useContext, useEffect, useLayoutEffect, useState } from "react"
import { callBackground } from "@/background/api"
import { announce } from "@/components/keyward/announcer"
import { BrandIcon, providerName } from "@/components/keyward/brand-icon"
import { notifyError } from "@/components/keyward/notify"
import { settingsSections } from "@/components/keyward/settings-sections"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useAction } from "@/hooks/use-action"
import { useDelayedNotice } from "@/hooks/use-delayed-notice"
import {
  COPIED_FEEDBACK_MS,
  useTransientValue,
} from "@/hooks/use-transient-value"
import { type MessageKey, searchLabels, t } from "@/lib/i18n"
import { onVaultLock } from "@/lib/popup-session"
import { searchMatcher } from "@/lib/search-text"
import type { Settings } from "@/lib/settings"
import { cn } from "@/lib/utils"
import { RECORD_KINDS } from "@/lib/vault-record"
import { useOpenOptions } from "../header"
import { loadItemScreens } from "../item-screens"
import { PanelSelection, RestorePanelDetail } from "../navigation-context"
import { PairingActive } from "../panel-pairing"
import { clearViewCache } from "../view-cache"
import type { View } from "../views"
import { NO_FOLDER, scopedFilters, validFilter } from "./account-filters"
import { useFolderView } from "./folder-view"
import { ListArea } from "./list-area"
import { type ListPlace, usePlaceState } from "./list-place"
import { MainHeader } from "./main-header"
import { type QuickAction, QuickActions } from "./quick-actions"
import { SearchBar } from "./search-bar"
import { useListNavigation } from "./use-list-navigation"
import { useMainLists } from "./use-main-lists"

/** The page's logins, or the search results, under the search box and the provider tabs. */
interface MainProps {
  focusSearch?: boolean
  density: Settings["density"]
  /** Searches the whole vault while not empty; the page's logins show otherwise. */
  query: string
  onQuery: (query: string) => void
  place: ListPlace
  onNavigate: (view: View) => void
}

// Retire pending replies, keyboard actions and held rows together, even before the next sync.
export function MainView(props: MainProps) {
  const [generation, setGeneration] = useState(0)
  const { place } = props
  useEffect(
    () =>
      onVaultLock(() => {
        delete place.loaded
        place.openedItem = null
        setGeneration((n) => n + 1)
      }),
    [place],
  )
  return <MainContent key={generation} {...props} />
}

function MainContent(props: MainProps) {
  const { query, place, onNavigate } = props
  const openOptions = useOpenOptions()
  const pairing = useContext(PairingActive)
  const [quick, setQuick] = useState(false)
  useEffect(() => {
    if (pairing) setQuick(false)
  }, [pairing])
  const selected = useContext(PanelSelection) !== null
  const dismissDetail = () => {
    if (selected) onNavigate({ name: "main" })
  }
  const [tab, changeTab] = usePlaceState(place, "tab")
  const [itemFilter, chooseItemFilter] = usePlaceState(place, "itemFilter")
  const [groupFilters, changeGroupFilters] = usePlaceState(
    place,
    "groupFilters",
  )
  const folderView = useFolderView(place, () => {
    chooseItemFilter("all")
    if (query) navigation.search.onQuery("")
    if (groupFilters.shown.length || Object.keys(groupFilters.choices).length)
      changeGroupFilters(scopedFilters(groupFilters.accountId))
  })
  const source = { query, tab, groupFilters, itemFilter, place }
  const lists = useMainLists(source)
  const { loading, anyVaultReady, hasReadyBitwarden } = lists
  const pending = loading && !lists.vaults.length && !lists.failed
  const showSearch = anyVaultReady || (pending && place.hadSearch)
  // The rows measure the element that scrolls them as they mount, so it has to be there first.
  const [scrollerMounted, setScrollerMounted] = useState(false)
  useLayoutEffect(() => setScrollerMounted(true), [])
  const listReady = lists.listReady && scrollerMounted
  const searching = useDelayedNotice(
    Boolean(lists.search) && !lists.listReady && !lists.failed,
    160,
  )
  const generator = () => onNavigate({ name: "generator" })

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
      preferredProvider:
        lists.activeTab === "all" ? undefined : lists.activeTab,
      folderId,
      startRecord: browsing
        ? RECORD_KINDS.find((kind) => kind === lists.filter)
        : undefined,
      startWithNote: browsing && lists.filter === "notes",
    })
  }

  useEffect(() => {
    if (!listReady) return
    // Loaded by the time an item or tool is opened, which then shows without a blank frame.
    const idle = requestIdleCallback(
      () => void loadItemScreens().catch(() => {}),
    )
    return () => cancelIdleCallback(idle)
  }, [listReady])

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
    if (loading) return
    place.hadSearch = anyVaultReady
    if (!anyVaultReady && query) props.onQuery("")
  }, [loading, anyVaultReady, place, query, props.onQuery])

  const navigation = useListNavigation({
    source,
    lists,
    listReady,
    focusSearch: props.focusSearch,
    onQuick: () => setQuick(true),
    changeTab: (next) => {
      dismissDetail()
      changeTab(next)
    },
    onQuery: (next) => {
      dismissDetail()
      props.onQuery(next)
    },
    onNavigate,
  })

  const resetScope = () => {
    dismissDetail()
    const list = navigation.list.ref.current
    if (list) list.scrollTop = 0
    place.scrollTop = 0
  }

  const recent = () => onNavigate({ name: "recent" })
  const security = () => onNavigate({ name: "security" })
  const quickActions = (text: string) => {
    const matches = searchMatcher(text)
    const actions: QuickAction[] = []
    const add = (
      key: MessageKey,
      Icon: LucideIcon,
      run: QuickAction["run"] | false,
      alias = "",
    ) => {
      if (run && (!text || matches(`${searchLabels(key)} ${alias}`)))
        actions.push({ label: t(key), Icon, run })
    }
    add("popup.generator.title", WandSparklesIcon, generator)
    add("popup.settings", SettingsIcon, () => openOptions())
    if (text)
      for (const { hash, Icon, key } of settingsSections)
        add(key, Icon, () => openOptions(hash), hash)
    add("popup.main.add", PlusIcon, lists.scopeReady && addItem)
    add("popup.recent.title", HistoryIcon, anyVaultReady && recent)
    add("popup.security.title", ShieldCheckIcon, hasReadyBitwarden && security)
    add(
      "popup.main.sync",
      RefreshCwIcon,
      hasReadyBitwarden && !syncing && syncAll,
    )
    add("popup.main.lockAll", LockIcon, anyVaultReady && lockAll)
    return actions
  }

  const providerTabs = lists.tabsShown && (
    <Tabs {...navigation.tabs}>
      <TabsList className="w-full">
        <TabsTrigger value="all">
          {t(query.trim() ? "popup.main.all" : "popup.main.thisSite")}
        </TabsTrigger>
        {lists.providerKinds.map((kind) => (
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
  )

  return (
    <div className={selected ? "contents" : "flex min-h-0 flex-1 flex-col"}>
      <div className="@container/toolbar col-span-full min-w-0 shrink-0">
        <MainHeader
          tabs={providerTabs}
          pending={pending}
          search={
            showSearch && (
              <SearchBar
                {...navigation.search}
                searching={searching}
                disabled={anyVaultReady && !lists.scopeReady}
                passwords={
                  lists.activeTab === "apple" ||
                  (lists.activeTab === "all" &&
                    anyVaultReady &&
                    !hasReadyBitwarden)
                }
              />
            )
          }
          account={lists.account}
          onRecent={recent}
          host={lists.page?.host}
          siteUrl={lists.page?.url}
          vaults={lists.vaults}
          onLocked={lists.load}
          syncEnabled={hasReadyBitwarden}
          syncing={syncing}
          synced={Boolean(syncConfirmed) && !syncing}
          onSync={() => void syncAll()}
          onLockAll={() => void lockAll()}
        />
        {lists.page?.paused && (
          <div className="mr-4 mb-2 ml-6 flex items-center justify-between gap-2 text-sm">
            <span className="truncate">{t("options.sites.paused")}</span>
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
      </div>
      <div
        {...navigation.list}
        id="item-list"
        aria-busy={(!lists.listReady && !lists.failed) || undefined}
        data-searching={searching || undefined}
        className={cn(
          "@container/items min-h-0 min-w-0 flex-1 overflow-y-auto pb-2",
          selected && "bg-muted/15",
        )}
      >
        {scrollerMounted && (
          <RestorePanelDetail value={navigation.restoreDetail}>
            <ListArea
              lists={lists}
              folderView={folderView}
              density={props.density}
              scrollElement={navigation.list.ref}
              place={place}
              onChooseItemFilter={(filter) => {
                resetScope()
                chooseItemFilter(filter)
              }}
              onGroupFiltersChange={(filters) => {
                resetScope()
                changeGroupFilters(filters)
              }}
              onNavigate={navigation.openFromList}
            />
          </RestorePanelDetail>
        )}
      </div>
      <footer className="@container/footer relative col-span-full flex shrink-0 flex-wrap items-center gap-0.5 border-t bg-background px-4 py-3">
        <Button
          variant="ghost"
          className={cn(
            "px-1.5 text-[13px] text-foreground/85 transition-colors hover:text-foreground last-of-type:grow @max-[344px]/footer:px-[7px]",
            // Reserve the footer height until we know whether Generator stands alone.
            loading && !lists.failed && "invisible",
          )}
          onClick={generator}
        >
          <WandSparklesIcon className="@max-[344px]/footer:hidden" />
          {t("popup.generator.title")}
        </Button>
        {hasReadyBitwarden && (
          <Button
            variant="ghost"
            className="px-1.5 text-[13px] text-foreground/85 hover:text-foreground @max-[344px]/footer:px-[7px]"
            onClick={security}
          >
            <ShieldCheckIcon className="@max-[344px]/footer:hidden" />
            {t("popup.security.title")}
          </Button>
        )}
        {(lists.scopeReady || lists.account) && (
          <Button
            className="ml-auto text-[13px] @max-[344px]/footer:px-2"
            disabled={!lists.scopeReady}
            onClick={addItem}
          >
            <PlusIcon className="@max-[344px]/footer:hidden" />
            {t("popup.main.add")}
          </Button>
        )}
        <div
          ref={folderView.dropArea}
          className="absolute inset-0 flex bg-background px-4 py-2 empty:hidden"
        />
      </footer>
      {quick && (
        <QuickActions
          actions={quickActions}
          search={
            lists.scopeReady
              ? (text) => {
                  if (text) navigation.search.onQuery(text)
                  const field = navigation.search.inputRef.current
                  field?.focus()
                  if (!text) field?.select()
                }
              : undefined
          }
          onClose={() => setQuick(false)}
        />
      )}
    </div>
  )
}
