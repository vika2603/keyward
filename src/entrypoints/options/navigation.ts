import { createContext, useContext, useLayoutEffect } from "react"
import { currentLanguage } from "@/lib/i18n"
import { PANEL_SETTINGS_READY } from "@/lib/side-panel"

export const inPanel =
  globalThis.window?.parent !== globalThis.window &&
  new URLSearchParams(location.search).has("panel")

// A document load event says nothing about the settings and accounts still being fetched.
export const PageReady = createContext<(() => void) | null>(null)

export function usePageReady() {
  const ready = useContext(PageReady)
  useLayoutEffect(() => {
    if (ready) ready()
    else if (inPanel)
      window.parent.postMessage(PANEL_SETTINGS_READY, location.origin)
  }, [ready])
}

/** The settings page shown, named by the address's hash, such as "vaults" or "onboard". */
export function currentHash(): string {
  const page = location.hash.replace(/^#/, "").split("?")[0] ?? ""
  // Keep links to the previous locations of the global preferences working.
  if (page === "fill" || location.hash === "#vaults?section=save")
    return "general"
  return page
}

export function navigate(hash: string): void {
  location.hash = hash
}

export function debugTitle() {
  return currentLanguage() === "zh-CN" ? "协议调试" : "Protocol debug"
}

export function activityTitle() {
  return currentLanguage() === "zh-CN" ? "日志" : "Logs"
}
