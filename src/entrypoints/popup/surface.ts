import { panelWindowId } from "@/lib/side-panel"

export const isSidePanel = !!panelWindowId
export const isPoppedOut = new URLSearchParams(globalThis.location?.search).has(
  "window",
)
export const isToolbarPopup = !isSidePanel && !isPoppedOut

/** Close only the panel belonging to this window, preserving the toolbar preference. */
export const closePanel =
  panelWindowId && typeof browser.sidePanel?.close === "function"
    ? async () => {
        const windowId = await panelWindowId
        if (windowId !== undefined) await browser.sidePanel.close({ windowId })
      }
    : undefined

/** A panel stays visible across tab switches and same-tab navigations in its own window. */
export function onPanelPageChange(refresh: () => void) {
  if (!panelWindowId) return
  let windowId: number | undefined
  void panelWindowId.then((id) => {
    windowId = id
  })
  const activated = (tab: Browser.tabs.OnActivatedInfo) => {
    if (tab.windowId === windowId) refresh()
  }
  const updated = (
    _id: number,
    change: Browser.tabs.OnUpdatedInfo,
    tab: Browser.tabs.Tab,
  ) => {
    if (tab.windowId !== windowId || !tab.active) return
    // Reloading the same URL keeps the selection. Chrome omits URLs for restricted pages,
    // so their loading event still needs to clear the previous site's context.
    if (change.url !== undefined || (change.status === "loading" && !tab.url))
      refresh()
  }
  browser.tabs.onActivated.addListener(activated)
  browser.tabs.onUpdated.addListener(updated)
  return () => {
    browser.tabs.onActivated.removeListener(activated)
    browser.tabs.onUpdated.removeListener(updated)
  }
}
