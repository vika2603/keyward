import {
  type KeyboardEvent,
  type MouseEvent,
  type UIEvent,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { hasOpenPopupLayer } from "@/components/keyward/open-layer"
import { PanelSelection } from "../navigation-context"
import { isToolbarPopup } from "../surface"
import { saveNavigationState } from "../view-cache"
import type { View } from "../views"
import { listedItemKey } from "./list-place"
import type { ProviderTab } from "./lists"
import type { MainListSource, MainListsState } from "./use-main-lists"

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
  row?.focus()
  if (action === "click") row?.click()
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

/** Keep the search box, provider tabs and virtual rows in step as results arrive. */
export function useListNavigation({
  source,
  lists,
  listReady,
  focusSearch,
  changeTab,
  onQuery,
  onNavigate,
}: {
  source: MainListSource
  lists: MainListsState
  listReady: boolean
  focusSearch?: boolean
  changeTab: (tab: ProviderTab) => void
  onQuery: (query: string) => void
  onNavigate: (view: View) => void
}) {
  const selected = useContext(PanelSelection)
  const { place, query, tab, itemFilter, groupFilters } = source
  const { anyVaultReady } = lists
  const search = query.trim()

  // Skip search autofocus when the previously opened row is ready to take focus immediately.
  const [returnsToItem] = useState(
    place.openedItem !== null && place.loaded !== undefined,
  )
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
    if (selected && !pendingRow.current) return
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
      // Coming back leaves the focus on the page or in the search box. From anywhere else the user
      // has moved on while the list loaded, and keeps it.
      const focused = document.activeElement
      const hasMovedOn =
        focused !== document.body && focused !== searchRef.current
      if (!action && hasMovedOn) {
        place.openedItem = null
        return
      }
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
      if (row) activateRow(row, action)
      // The item is no longer in the list.
      else if (!action) searchRef.current?.focus()
    }
    // New results scroll back to the top, which the virtual rows hear of with the next frame. Until
    // then the first row they draw can be one further down.
    if (pendingRow.current) request = requestAnimationFrame(reachRow)
    else reachRow()
    return () => cancelAnimationFrame(request)
  }, [listReady, lists.failed, anyVaultReady, place, selected])

  const openFromList = (next: View) => {
    place.openedItem = openedItemOf(next)
    place.openedBranch = branchOf(document.activeElement)
    onNavigate(next)
  }

  function switchTab(next: ProviderTab) {
    if (tab === next) return
    cancelPendingRow()
    place.openedItem = null
    if (!search) {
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
    const nextSearch = next.trim()
    if (!search && nextSearch) rememberPosition()
    if (search && !nextSearch) restorePosition(tab)
    else if (search !== nextSearch) {
      // The rows so far stay in place until the results are in.
      place.scrollTop = 0
      restoreScroll.current = true
    }
    onQuery(next)
  }

  // The search shortcut is shared by the list and its sibling detail pane.
  const handleShortcut = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (
      (event.key !== "/" && event.key !== "Escape") ||
      event.defaultPrevented ||
      event.isComposing ||
      searchRef.current?.disabled ||
      hasOpenPopupLayer()
    )
      return
    if (
      event.key === "/" &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      searchRef.current &&
      event.target instanceof Element &&
      !event.target.closest("input, textarea, [contenteditable]")
    ) {
      event.preventDefault()
      searchRef.current.focus()
      searchRef.current.select()
    }
    if (event.key === "Escape" && query && !selected) {
      event.preventDefault()
      changeQuery("")
      searchRef.current?.focus()
    }
  })
  useEffect(() => {
    const handle = (event: globalThis.KeyboardEvent) => handleShortcut(event)
    window.addEventListener("keydown", handle)
    return () => window.removeEventListener("keydown", handle)
  }, [])

  return {
    openFromList,
    search: {
      query,
      onQuery: changeQuery,
      autoFocus: !returnsToItem,
      inputRef: searchRef,
      onBlur: cancelPendingRow,
      onFocusFirstRow: () => firstRow("focus"),
      onOpenFirstRow: () => firstRow("click"),
    },
    tabs: {
      value: lists.activeTab,
      onValueChange: switchTab,
      // A mouse click changes the scope without blurring a search in progress.
      // Keyboard navigation still moves focus between the tabs.
      onMouseDown(event: MouseEvent) {
        if (event.button === 0 && document.activeElement === searchRef.current)
          event.preventDefault()
      },
      onKeyDown(event: KeyboardEvent) {
        if (event.key === "ArrowDown" && !event.defaultPrevented) {
          event.preventDefault()
          firstRow("focus")
        }
      },
    },
    list: {
      ref: listRef,
      onScroll(event: UIEvent<HTMLDivElement>) {
        if (listReady) place.scrollTop = event.currentTarget.scrollTop
      },
      onScrollEnd() {
        // App also saves on pagehide and navigation, including mid-scroll.
        if (listReady && isToolbarPopup)
          void saveNavigationState({ name: "main" }, query, place)
      },
      onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
        if (!(event.target instanceof HTMLButtonElement)) return
        const buttons = rowButtons()
        const index = buttons.indexOf(event.target)
        if (index < 0) return
        event.preventDefault()
        const next = index + (event.key === "ArrowDown" ? 1 : -1)
        if (next < 0) searchRef.current?.focus()
        else {
          const row = buttons[Math.min(next, buttons.length - 1)]
          row?.focus()
          if (
            selected &&
            row &&
            row !== event.target &&
            !row.dataset.row?.startsWith("folder:")
          )
            row.click()
        }
      },
    },
  }
}
