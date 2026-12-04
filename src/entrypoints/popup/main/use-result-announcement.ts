import { useEffect } from "react"
import { announce } from "@/components/keyward/announcer"
import { joinSentences, t } from "@/lib/i18n"

/** How long a search's count stays the same before it is read out, so typing is not interrupted. */
const SETTLE_MS = 500

const NO_VAULTS: readonly string[] = []

/**
 * The count last read out for the search in the box, with the vaults it left out. It outlives the
 * main view, which closes while an item is open: coming back to the same results is not news.
 */
let announcedResult: string | null = null

function resultText(search: string, count: number): string {
  if (count === 0) return t("popup.main.noResults", { query: search })
  if (count === 1) return t("popup.main.oneResult")
  return t("popup.main.resultCount", { count })
}

/**
 * Has a screen reader read out how many items a search found once the count settles, and again
 * only when it changes. `count` is null while the list is not ready; `search` may then be empty
 * only because the vaults have not loaded, which is not a cleared search. `unsearched` names the
 * vaults that failed to load, whose items the count cannot include.
 */
export function useResultAnnouncement(
  search: string,
  count: number | null,
  unsearched: readonly string[] = NO_VAULTS,
): void {
  // One string, so that the same vaults in a new array are not news.
  const unsearchedNames = unsearched.join("\n")
  useEffect(() => {
    if (count === null) return
    if (!search) {
      announcedResult = null
      return
    }
    const result = `${count}\n${unsearchedNames}`
    if (result === announcedResult) return
    const timer = setTimeout(() => {
      announcedResult = result
      const vaults = unsearchedNames ? unsearchedNames.split("\n") : []
      announce(
        joinSentences([
          resultText(search, count),
          ...vaults.map((vault) => t("popup.main.vaultNotSearched", { vault })),
        ]),
      )
    }, SETTLE_MS)
    return () => clearTimeout(timer)
  }, [search, count, unsearchedNames])
}
