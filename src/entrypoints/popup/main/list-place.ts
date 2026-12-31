import { useCallback, useState } from "react"
import { type AccountFilters, NO_ACCOUNT_FILTERS } from "./account-filters"
import type { ItemFilter } from "./item-list"
import type { ProviderTab } from "./lists"
import type { LoadedLists } from "./use-main-lists"

/**
 * Where the main list was left. The popup keeps one for as long as it is open and the main view
 * writes to it as the user moves, so coming back from an item finds the list as it was.
 */
export interface ListPlace {
  /** Rebuild a mounted panel list after an item mutation or a jump to another folder. */
  revision?: number
  tab: ProviderTab
  /** Owned by this popup until its current search is cleared. */
  searchId?: string
  /** Keep type-ahead on return within this popup even when cached rows were cleared. */
  hadSearch?: boolean
  /** The list filter the user chose, or null while the site decides it. */
  itemFilter: ItemFilter | null
  /** Vaults whose logins for the site were folded. */
  foldedSiteVaults: ReadonlySet<string>
  /** Expanded personal folders and collapsed collections. Collection paths stay in memory. */
  branchOverrides?: ReadonlySet<string>
  createdFolder?: { vaultId: string; id: string }
  groupFilters: AccountFilters
  scrollTop: number
  /** Inactive split panes keep only their row keys, never the details or revealed fields. */
  tabDetails?: Partial<Record<ProviderTab, string>>
  /** Unsearched positions in other tabs, for this popup only. */
  tabScroll?: Partial<
    Record<
      ProviderTab,
      Pick<ListPlace, "itemFilter" | "groupFilters" | "scrollTop">
    >
  >
  /** Search results have their own positions, discarded when the query changes. */
  searchScroll?: ListPlace["tabScroll"]
  /** Disambiguates multiple appearances of an item in shared collections. */
  openedBranch?: string
  /** The item opened from the list, whose row takes the focus back once the list shows again. */
  openedItem: string | null
  /**
   * What the list showed last, drawn at once on return while it loads anew. The popup drops it as
   * soon as a vault changes, so no name of a locked vault shows again.
   */
  loaded?: LoadedLists
}

/** Only the unsearched list positions survive a change of page, query or vault access. */
export function clearTabContext(place: ListPlace) {
  delete place.tabDetails
  delete place.searchScroll
}

/** Names a listed item, as its row's `data-row` does. */
export function listedItemKey(vaultId: string, itemId: string): string {
  return `${vaultId}:${itemId}`
}

export function newListPlace(): ListPlace {
  return {
    tab: "all",
    itemFilter: null,
    foldedSiteVaults: new Set(),
    groupFilters: NO_ACCOUNT_FILTERS,
    scrollTop: 0,
    openedItem: null,
  }
}

/** One part of the list's place as state, whose setter also writes it to `place`. */
export function usePlaceState<Key extends keyof ListPlace>(
  place: ListPlace,
  key: Key,
): [ListPlace[Key], (value: ListPlace[Key]) => void] {
  const [value, setValue] = useState(place[key])
  const change = useCallback(
    (next: ListPlace[Key]) => {
      place[key] = next
      setValue(next)
    },
    [place, key],
  )
  return [value, change]
}
