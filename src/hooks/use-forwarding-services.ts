import { useEffect } from "react"
import { notifyError } from "@/components/keyward/notify"
import { useBackgroundQuery } from "./use-background-query"

export function useForwardingServices(enabled = true) {
  const { data, reload } = useBackgroundQuery(
    "generator.forwardingStatus",
    null,
    { enabled, onError: notifyError },
  )
  useEffect(() => {
    if (!enabled) return
    const refresh = (changes: Record<string, unknown>, area: string) => {
      if (
        area === "local" &&
        Object.keys(changes).some((key) => key.startsWith("emailAlias."))
      )
        reload()
    }
    browser.storage.onChanged.addListener(refresh)
    return () => browser.storage.onChanged.removeListener(refresh)
  }, [enabled, reload])
  return data ?? []
}
