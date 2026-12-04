import { useEffect, useRef } from "react"
import { announce } from "@/components/keyward/announcer"
import { t } from "@/lib/i18n"

/** How long a search's count stays the same before it is read out, so typing is not interrupted. */
const SETTLE_MS = 500

function resultText(search: string, count: number): string {
  if (count === 0) return t("popup.main.noResults", { query: search })
  if (count === 1) return t("popup.main.oneResult")
  return t("popup.main.resultCount", { count })
}

/**
 * Has a screen reader read out how many items a search found once the count settles, and again
 * only when it changes. `count` is null while the results are not in.
 */
export function useResultAnnouncement(
  search: string,
  count: number | null,
): void {
  const announced = useRef<number | null>(null)
  useEffect(() => {
    if (!search) {
      announced.current = null
      return
    }
    if (count === null || count === announced.current) return
    const timer = setTimeout(() => {
      announced.current = count
      announce(resultText(search, count))
    }, SETTLE_MS)
    return () => clearTimeout(timer)
  }, [search, count])
}
