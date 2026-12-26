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
import type { InactiveItem } from "@/lib/providers/types"
import { searchMatcher } from "@/lib/search-text"
import { isPoppedOut } from "../pop-out"
import {
  type AccountFilters,
  NO_ACCOUNT_FILTERS,
  narrowed,
} from "./group-filter"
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

/** The replies the lists are drawn from. */
export interface LoadedLists {
  state: PopupState
  allItems: VaultView[] | null
  reply: SearchReply | null
}

/**
 * Load page matches first. Only a visit to the library needs all the vault's items.
 */
export function useMainLists({
  query,
  tab,
  groupFilters,
  itemFilter,
  place,
}: {
  /** Searches the whole vault while not empty; the page's logins show otherwise. */
  query: string
  tab: ProviderTab
  groupFilters: AccountFilters
  itemFilter: ItemFilter | null
  /** Keeps the replies for the next visit. */
  place: ListPlace
}) {
  const [earlier] = useState(place.loaded)
  const stateQuery = useBackgroundQuery("popup.state", null, {
    initial: earlier?.state,
    onError: notifyError,
  })
  const popupState = stateQuery.data
  // A combined popup can stay on This site or Passwords for its entire lifetime.
  // Once opened, keep the library ready for repeat visits until the vaults lock.
  const pageVaults = popupState?.vaults ?? NO_VAULTS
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
  const answersSearch =
    reply?.query === query.trim() &&
    reply.tab === tab &&
    reply.accountId === groupFilters.accountId
  const stillHolds =
    reply?.source === popupState ||
    (reply?.vaults && sameVaultsOpen(reply.source, popupState))
  const current = answersSearch && stillHolds ? reply : null
  const results = current?.vaults ?? null
  const searchFailed = current?.vaults === null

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
        Boolean(latest?.syncFailed) !== Boolean(vault.syncFailed)
      )
    }
    if (popupState.vaults.some(stale) || allItems?.some(stale)) {
      if (!isPoppedOut || document.hasFocus()) load()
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
        vaults: popupState?.vaults ?? NO_VAULTS,
        results,
        allItems,
        query,
        tab,
        accountId: groupFilters.accountId,
      }),
    [popupState, results, allItems, query, tab, groupFilters.accountId],
  )
  const { search, browsing, filterable } = lists

  // On return, follow the active page and edits made in another window. Never poll an idle vault.
  useEffect(() => {
    if (!isPoppedOut && (tab !== "apple" || !search)) return
    const refresh = isPoppedOut ? load : reloadState
    window.addEventListener("focus", refresh)
    return () => window.removeEventListener("focus", refresh)
  }, [tab, search, load, reloadState])

  const scope =
    lists.account?.id ??
    (lists.activeTab === "all" ? undefined : lists.activeTab)
  const nativeLookup =
    search.includes(".") &&
    lists.activeTab !== "bitwarden" &&
    popupState?.vaults.some(
      (vault) => vault.kind === "apple" && vault.status === "ready",
    )
  useEffect(() => {
    if (!search) return setReply(null)
    const request = {
      query: search,
      source: popupState,
      tab,
      accountId: groupFilters.accountId,
    }
    let stale = false
    const timer = setTimeout(
      () => {
        callBackground("popup.search", { query: search, scope }).then(
          (found) => !stale && setReply({ ...request, vaults: found }),
          (error) => {
            if (stale) return
            setReply({ ...request, vaults: null })
            notifyError(error)
          },
        )
      },
      nativeLookup ? NATIVE_SEARCH_DELAY_MS : LOCAL_SEARCH_DELAY_MS,
    )
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [search, popupState, tab, groupFilters.accountId, scope, nativeLookup])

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
  const loading = popupState === null
  const waitingForItems = browsing && allItems === null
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
    page: popupState?.page ?? null,
    vaults: pageVaults,
    hasReadyBitwarden,
    prepareLibrary,
    browsed,
    browsable: browsing && browsed.length > 0,
    listReady: !(loading || (search && results === null) || waitingForItems),
    load: loadChanged,
  }
}

export type MainListsState = ReturnType<typeof useMainLists>
