export type ToolbarMode = "popup" | "sidePanel"

export interface PanelState {
  side: "left" | "right"
  expanded: boolean
}

export function isPanelOffset(value: unknown): value is number {
  return typeof value === "number" && value >= 0 && value <= 1
}

export function supportsPanelButton() {
  const panel = browser.sidePanel
  return (
    typeof panel?.open === "function" &&
    typeof panel.close === "function" &&
    typeof panel.getLayout === "function" &&
    typeof panel.onOpened?.addListener === "function" &&
    typeof panel.onClosed?.addListener === "function"
  )
}

/** Chromium derivatives can expose a partial sidePanel API. */
export function supportsSidePanel() {
  const panel = browser.sidePanel
  return (
    typeof panel?.getPanelBehavior === "function" &&
    typeof panel.setPanelBehavior === "function" &&
    typeof panel.setOptions === "function" &&
    typeof browser.action?.setPopup === "function" &&
    typeof browser.windows?.getCurrent === "function"
  )
}

export const SIDE_PANEL_PATH = "/sidepanel.html"

/** Chrome reports -1 for a side panel in runtime.getContexts. Its own window is authoritative. */
export const panelWindowId =
  globalThis.location?.protocol === "chrome-extension:" &&
  location.pathname === SIDE_PANEL_PATH
    ? browser.windows.getCurrent().then((window) => window.id)
    : undefined

/** Only the options frame in this panel can request its own dismissal. */
export const CLOSE_PANEL_SETTINGS = "keyward.closePanelSettings"
export const PANEL_SETTINGS_READY = "keyward.panelSettingsReady"

/** A window-scoped offer from the worker, never a pairing code or a vault identifier. */
export const PAIR_IN_PANEL = "keyward.pairInPanel"
