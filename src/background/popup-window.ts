import { storage } from "wxt/utils/storage"
import type { PopupView } from "./api"

/** Store only the clicked identity while waiting for the popup to open. */
type PopupRequest =
  | PopupView
  | {
      name: "menuLogin"
      tabId: number
      origin: string
      vaultId: string
      loginId: string
      edit: boolean
    }

/** The view the popup opens on next, set by a command or the in-page menu. */
const requestedViewItem = storage.defineItem<PopupRequest>("session:popup.view")

/** Opens the toolbar popup on a given view, in a popup window when the browser refuses. */
export async function openPopup(view: PopupRequest): Promise<void> {
  await requestedViewItem.setValue(view)
  try {
    await browser.action.openPopup()
  } catch {
    await browser.windows.create({
      url: browser.runtime.getURL("/popup.html"),
      type: "popup",
      width: 400,
      height: 600,
    })
  }
}

/** The view the popup was last asked to open on, which it takes once. */
export async function takeRequestedView(): Promise<PopupRequest | null> {
  const requested = await requestedViewItem.getValue()
  await requestedViewItem.removeValue()
  return requested
}
