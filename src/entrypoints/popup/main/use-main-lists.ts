import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
} from "react"
import {
  type BackgroundApi,
  callBackground,
  VAULTS_CHANGED_KEY,
  type VaultView,
} from "@/background/api"
import { isUnsupportedRequest } from "@/components/keyward/errors"
import { notifyError } from "@/components/keyward/notify"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { loginTools } from "@/lib/login-tools"
import { onCodeChange } from "@/lib/popup-session"
import { isCodeFor } from "@/lib/providers/apple/listing"
import type { InactiveItem } from "@/lib/providers/types"
import { loginMatcher, searchMatcher } from "@/lib/search-text"
import { searchSite } from "@/lib/site"
import { isSidePanel, isToolbarPopup, onPanelPageChange } from "../surface"
import {
  type AccountFilters,
  NO_ACCOUNT_FILTERS,
  narrowed,
} from "./account-filters"
import { type ItemFilter, offeredFilters, shownFilter } from "./item-list"
import type { ListPlace } from "./list-place"
import { mainLists, type ProviderTab } from "./lists"

// Coalesce fast edits locally. A domain lookup can also ask the native Passwords helper.
const LOCAL_SEARCH_DELAY_MS = 24
const NATIVE_SEARCH_DELAY_MS = 80

const NO_VAULTS: VaultView[] = []

type PopupState = BackgroundApi["popup.state"]["result"]

/** The results of a search, or null when it failed, with all that they depend on. */
interface SearchReply {
  query: string
  source: PopupState | null
  tab: ProviderTab
  accountId?: string
  vaults: VaultView[] | null
}

/** Whether the same vaults are open as before, so what was found in them may stay in view. */
function sameVaultsOpen(before: PopupState | null, after: PopupState | null) {
  if (!before || !after || before.vaults.length !== after.vaults.length)
    return false
  return before.vaults.every((vault, index) => {
    const now = after.vaults[index]
    return vault.id === now?.id && vault.status === now.status
  })
}

/** Code availability can arrive after the logins. Never block the list or read a code here. */
function useSiteVaults(state: PopupState | null) {
  const vaults = state?.vaults ?? NO_VAULTS
  const url = state?.page?.url ?? ""
  const enabled =
    !!url &&
    vaults.some(
      (vault) =>
        vault.kind === "apple" &&
        vault.status === "ready" &&
        vault.logins.length,
    )
  const {
    data: accounts,
    reload,
    error,
  } = useBackgroundQuery("apple.codeAccounts", { url }, { enabled })
  useEffect(() => {
    return enabled ? onCodeChange(reload) : undefined
  }, [enabled, reload])
  return useMemo(() => {
    if (!accounts || error) return vaults
    return vaults.map((vault) =>
      vault.kind !== "apple"
        ? vault
        : {
            ...vault,
            logins: vault.logins.map((login) => ({
              ...login,
              hasCode:
                login.hasCode ??
                accounts.some((account) =>
                  isCodeFor(account, login.username, login.host ?? ""),
                ),
            })),
          },
    )
  }, [accounts, error, vaults])
}

/** The replies the lists are drawn from. */
export interface LoadedLists {
  state: PopupState
  allItems: VaultView[] | null
  reply: SearchReply | null
}

/** Snapshot shared by the list loader and navigation for this render. */
export interface MainListSource {
  /** Searches the whole vault while not empty; the page's logins show otherwise. */
  query: string
  tab: ProviderTab
  groupFilters: AccountFilters
  itemFilter: ItemFilter | null
  /** Keeps the replies for the next visit. */
  place: ListPlace
}

/** Load page matches first. Only a visit to the library needs all the vault's items. */
export function useMainLists({
  query,
  tab,
  groupFilters,
  itemFilter,
  place,
}: MainListSource) {
  const [earlier] = useState(isSidePanel ? undefined : place.loaded)
  const stateQuery = useBackgroundQuery(
    "popup.state",
    { deferCodes: true },
    {
      initial: earlier?.state,
      onError: notifyError,
    },
  )
  const popupState = stateQuery.data
  // A combined popup can stay on This site or Passwords for its entire lifetime.
  // Once opened, keep the library ready for repeat visits until the vaults lock.
  const pageVaults = useSiteVaults(popupState)
  const hasReadyBitwarden = pageVaults.some(
    (vault) => vault.kind === "bitwarden" && vault.status === "ready",
  )
  const [libraryRequested, setLibraryRequested] = useState(false)
  const prepareLibrary = () => {
    if (hasReadyBitwarden) setLibraryRequested(true)
  }
  const libraryEnabled =
    hasReadyBitwarden &&
    (libraryRequested ||
      tab === "bitwarden" ||
      pageVaults.every((vault) => vault.kind === "bitwarden"))
  useEffect(() => {
    setLibraryRequested(libraryEnabled)
  }, [libraryEnabled])
  const allItemsQuery = useBackgroundQuery("popup.allItems", null, {
    enabled: libraryEnabled,
    initial: earlier?.allItems,
  })
  /** Why the vaults could not be listed whole; shown only where the list would be. */
  const allItemsError = allItemsQuery.error
  const allItems = allItemsError ? NO_VAULTS : allItemsQuery.data
  const { reload: reloadState } = stateQuery
  const { reload: reloadAllItems } = allItemsQuery
  const load = useCallback(() => {
    reloadState()
    reloadAllItems()
  }, [reloadState, reloadAllItems])

  // Rows must stop accepting clicks and shortcuts as soon as the search changes,
  // including during the debounce and after a failed request. A search that only runs
  // again, as after a sync, leaves its rows in use until the new results replace them.
  const [reply, setReply] = useState<SearchReply | null>(earlier?.reply ?? null)
  /** Loads again after a change to the items, which the results so far do not show. */
  const loadChanged = useCallback(() => {
    setReply(null)
    load()
  }, [load])
  // Local labels are joined onto site, library and search replies without changing the vault version.
  useEffect(() => loginTools.watch(loadChanged), [loadChanged])
  useEffect(() => onPanelPageChange(reloadState), [reloadState])
  const text = query.trim()
  const sameScope =
    reply?.tab === tab && reply.accountId === groupFilters.accountId
  const stillHolds =
    reply?.source === popupState ||
    (reply?.vaults && sameVaultsOpen(reply.source, popupState))
  const current = sameScope && reply.query === text && stillHolds ? reply : null
  const apple = pageVaults.find(
    (vault) => vault.kind === "apple" && vault.status === "ready",
  )
  const localApple = apple && text && !searchSite(text) ? apple : undefined
  const localOnly =
    !!localApple &&
    (tab === "apple" || !pageVaults.some((vault) => vault.kind === "bitwarden"))
  const results = useMemo(() => {
    const found = current?.vaults ?? null
    if (!localApple || tab === "bitwarden") return found
    const matches = {
      ...localApple,
      logins: localApple.logins.filter(loginMatcher(text)),
    }
    if (localOnly) return [matches]
    return (
      found?.map((vault) =>
        vault.id === matches.id && vault.status === "ready" ? matches : vault,
      ) ?? null
    )
  }, [current, localApple, localOnly, tab, text])
  const searchFailed = !localOnly && current?.vaults === null

  const loadedItems = allItemsQuery.data
  const keepLoaded = useCallback(() => {
    if (popupState)
      place.loaded = { state: popupState, allItems: loadedItems, reply }
  }, [place, popupState, loadedItems, reply])
  useEffect(keepLoaded, [keepLoaded])

  // A background sync sends the same signal as a lock. Reading every item on each
  // signal would keep idle accounts unlocked while the popped-out window is open.
  const checkVaults = useEffectEvent((vaults: VaultView[]) => {
    const snapshots = new Map(vaults.map((vault) => [vault.id, vault]))
    const changed = (vault: VaultView) =>
      snapshots.get(vault.id)?.status !== vault.status
    if (
      !popupState ||
      popupState.vaults.length !== vaults.length ||
      popupState.vaults.some(changed) ||
      allItems?.some(changed) ||
      results?.some(changed)
    )
      return load()
    // Unlock can return cached rows before the server download finishes.
    // An unfocused standalone window reloads on focus without extending idle time.
    const stale = (vault: VaultView) => {
      const latest = snapshots.get(vault.id)
      return (
        latest?.syncVersion !== vault.syncVersion ||
        latest?.syncError !== vault.syncError
      )
    }
    if (popupState.vaults.some(stale) || allItems?.some(stale)) {
      if (isToolbarPopup || isSidePanel || document.hasFocus()) load()
      return
    }
    // The popup dropped them at the signal, not knowing yet that every vault is as it was.
    keepLoaded()
  })
  useEffect(() => {
    let active = true
    const refresh = (changes: Record<string, unknown>, area: string) => {
      if (
        (area === "local" && "sitePins" in changes) ||
        (area === "session" && "sitePauses" in changes)
      )
        return reloadState()
      if (area !== "local" || !(VAULTS_CHANGED_KEY in changes)) return
      void callBackground("popup.state", { statusOnly: true }).then(
        ({ vaults }) => {
          if (active) checkVaults(vaults)
        },
        () => {
          if (active) load()
        },
      )
    }
    browser.storage.onChanged.addListener(refresh)
    return () => {
      active = false
      browser.storage.onChanged.removeListener(refresh)
    }
  }, [load, reloadState])

  const lists = useMemo(
    () =>
      mainLists({
        vaults: pageVaults,
        results,
        allItems,
        query,
        tab,
        accountId: groupFilters.accountId,
      }),
    [pageVaults, results, allItems, query, tab, groupFilters.accountId],
  )
  const { search, browsing, filterable } = lists

  // On return, follow the active page and edits made in another window. Never poll an idle vault.
  useEffect(() => {
    // The panel already follows page and vault changes. Refocusing it must not reset a live list.
    if (isSidePanel || (isToolbarPopup && (tab !== "apple" || !search))) return
    const refresh = isToolbarPopup ? reloadState : load
    window.addEventListener("focus", refresh)
    return () => window.removeEventListener("focus", refresh)
  }, [tab, search, load, reloadState])

  const scope =
    lists.account?.id ??
    (lists.activeTab === "all" ? undefined : lists.activeTab)
  const nativeLookup = !!apple && !localApple && lists.activeTab !== "bitwarden"
  // A panel switching tabs needs new site rows but can reuse a live library search.
  const searchSource =
    isSidePanel &&
    current?.vaults &&
    current.source?.vaults.every(
      (vault, index) =>
        vault.syncVersion === popupState?.vaults[index]?.syncVersion,
    )
      ? current.source
      : popupState
  useEffect(() => {
    if (!search || localOnly) return setReply(null)
    const request = {
      query: search,
      source: searchSource,
      tab,
      accountId: groupFilters.accountId,
    }
    let version = 0
    let displayed: VaultView[] | undefined
    const run = async () => {
      const id = ++version
      try {
        const previous = displayed
        const found = await callBackground("popup.search", {
          query: search,
          scope: previous ? "apple" : scope,
        })
        if (id !== version) return
        // A code change only affects the Apple rows of an existing search.
        displayed = previous
          ? previous.flatMap((vault) =>
              vault.kind === "apple" ? found : [vault],
            )
          : found
        setReply({ ...request, vaults: displayed })
      } catch (error) {
        if (id !== version) return
        setReply({ ...request, vaults: null })
        notifyError(error)
      }
    }
    const timer = setTimeout(
      run,
      nativeLookup ? NATIVE_SEARCH_DELAY_MS : LOCAL_SEARCH_DELAY_MS,
    )
    const stop = nativeLookup
      ? onCodeChange(() => {
          if (version) void run()
        })
      : undefined
    return () => {
      version++
      clearTimeout(timer)
      stop?.()
    }
  }, [
    search,
    searchSource,
    tab,
    groupFilters.accountId,
    scope,
    nativeLookup,
    localOnly,
  ])

  // An old popup session can still carry per-account filters from before the account picker.
  const activeFilters =
    lists.accounts.length > 1 && !lists.account
      ? NO_ACCOUNT_FILTERS
      : groupFilters
  const browsed = useMemo(() => {
    if (!browsing) return NO_VAULTS
    if (!search || !results)
      return filterable.map((vault) =>
        narrowed(vault, activeFilters.choices[vault.id]),
      )

    const byId = new Map(results.map((vault) => [vault.id, vault]))
    const matches = searchMatcher(search)
    const matchesInactive = (item: InactiveItem) =>
      matches([item.name, item.username, item.host].join("\n"))
    return filterable.map((vault) => {
      const found = byId.get(vault.id)
      const searched = {
        ...vault,
        logins: found?.logins ?? [],
        notes: found?.notes ?? [],
        trashed: vault.trashed?.filter(matchesInactive),
        archived: vault.archived?.filter(matchesInactive),
      }
      return narrowed(searched, activeFilters.choices[vault.id])
    })
  }, [browsing, filterable, activeFilters, results, search])

  // Older backgrounds can still list site matches without supporting the full library.
  useEffect(() => {
    if (browsing && allItemsError && !isUnsupportedRequest(allItemsError))
      notifyError(allItemsError)
  }, [browsing, allItemsError])

  const browserHost =
    lists.activeTab === "bitwarden" ? null : (popupState?.page?.host ?? null)
  const offersSite = Boolean(browserHost) && !search
  const filters = useMemo(
    () => offeredFilters(lists.kindVaults, offersSite),
    [lists.kindVaults, offersSite],
  )
  const filter = shownFilter(
    itemFilter,
    filters,
    offersSite && lists.siteItemCount > 0,
  )
  const loading =
    popupState === null ||
    (isSidePanel && (stateQuery.pending || stateQuery.error !== null))
  const waitingForItems = browsing && allItems === null
  const listScope = useMemo(() => ({ popupState, scope }), [popupState, scope])
  const libraryFailed =
    browsing &&
    !search &&
    allItemsError !== null &&
    !isUnsupportedRequest(allItemsError)
  return {
    ...lists,
    browserHost,
    filters,
    filter,
    activeFilters,
    libraryFailed,
    loading,
    /** A request failed and its toast shows; the list stops waiting for it. */
    failed: stateQuery.error !== null || searchFailed,
    page: loading ? null : (popupState?.page ?? null),
    vaults: pageVaults,
    hasReadyBitwarden,
    prepareLibrary,
    browsed,
    browsable: browsing && browsed.length > 0,
    listScope,
    listReady: !(loading || (search && results === null) || waitingForItems),
    load: loadChanged,
  }
}

export type MainListsState = ReturnType<typeof useMainLists>
