import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
} from "react"
import {
  callBackground,
  VAULTS_CHANGED_KEY,
  type VaultView,
} from "@/background/api"
import { isUnsupportedRequest } from "@/components/keyward/errors"
import { notifyError } from "@/components/keyward/notify"
import { useBackgroundQuery } from "@/hooks/use-background-query"
import { textMatchesQuery } from "@/lib/search-text"
import { isPoppedOut } from "../pop-out"
import { type ItemFilter, offeredFilters, shownFilter } from "./all-items"
import {
  type AccountFilters,
  NO_ACCOUNT_FILTERS,
  narrowed,
} from "./group-filter"
import { mainLists, type ProviderTab } from "./lists"

// Coalesce fast edits locally. A domain lookup can also ask the native Passwords helper.
const LOCAL_SEARCH_DELAY_MS = 24
const NATIVE_SEARCH_DELAY_MS = 80

const NO_VAULTS: VaultView[] = []

/**
 * Load page matches first. Only a visit to the library needs all the vault's items.
 */
export function useMainLists({
  query,
  tab,
  groupFilters,
  itemFilter,
}: {
  /** Searches the whole vault while not empty; the page's logins show otherwise. */
  query: string
  tab: ProviderTab
  groupFilters: AccountFilters
  itemFilter: ItemFilter | null
}) {
  const stateQuery = useBackgroundQuery("popup.state", null, {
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
  // including during the debounce and after a failed request.
  const [reply, setReply] = useState<{
    query: string
    source: typeof popupState
    tab: ProviderTab
    accountId?: string
    vaults: VaultView[] | null
  } | null>(null)
  const current =
    reply?.query === query.trim() &&
    reply.source === popupState &&
    reply.tab === tab &&
    reply.accountId === groupFilters.accountId
      ? reply
      : null
  const results = current?.vaults ?? null
  const searchFailed = current?.vaults === null

  // A background sync sends the same signal as a lock. Reading every item on each
  // signal would keep idle accounts unlocked while the popped-out window is open.
  const checkVaults = useEffectEvent((vaults: VaultView[]) => {
    const status = new Map(vaults.map((vault) => [vault.id, vault.status]))
    const changed = (vault: VaultView) => status.get(vault.id) !== vault.status
    if (
      !popupState ||
      popupState.vaults.length !== vaults.length ||
      popupState.vaults.some(changed) ||
      allItems?.some(changed) ||
      results?.some(changed)
    )
      load()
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
    setReply(null)
    if (!search) return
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
    const byId =
      search && results
        ? new Map(results.map((vault) => [vault.id, vault]))
        : null
    return filterable.map((vault) => {
      const searched = byId
        ? {
            ...vault,
            logins: byId.get(vault.id)?.logins ?? [],
            notes: byId.get(vault.id)?.notes ?? [],
            trashed: vault.trashed?.filter((item) =>
              textMatchesQuery(
                [item.name, item.username ?? "", item.host ?? ""].join("\n"),
                search,
              ),
            ),
            archived: vault.archived?.filter((item) =>
              textMatchesQuery(
                [item.name, item.username ?? "", item.host ?? ""].join("\n"),
                search,
              ),
            ),
          }
        : vault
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
    load,
  }
}

export type MainListsState = ReturnType<typeof useMainLists>
