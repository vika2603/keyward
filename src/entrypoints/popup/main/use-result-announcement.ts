import { useEffect } from "react"
import { announce } from "@/components/keyward/announcer"
import { t } from "@/lib/i18n"

/** How long a search's count stays the same before it is read out, so typing is not interrupted. */
const SETTLE_MS = 500

/**
 * The count last read out for the search in the box. It outlives the main view, which closes while
 * an item is open: coming back to the same results is not news.
 */
let announcedCount: number | null = null

function resultText(search: string, count: number): string {
  if (count === 0) return t("popup.main.noResults", { query: search })
  if (count === 1) return t("popup.main.oneResult")
  return t("popup.main.resultCount", { count })
}

/**
 * Has a screen reader read out how many items a search found once the count settles, and again
 * only when it changes. `count` is null while the list is not ready; `search` may then be empty
 * only because the vaults have not loaded, which is not a cleared search.
 */
export function useResultAnnouncement(
  search: string,
  count: number | null,
): void {
  useEffect(() => {
    if (count === null) return
    if (!search) {
      announcedCount = null
      return
    }
    if (count === announcedCount) return
    const timer = setTimeout(() => {
      announcedCount = count
      announce(resultText(search, count))
    }, SETTLE_MS)
    return () => clearTimeout(timer)
  }, [search, count])
}
