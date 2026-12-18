import { createContext, useContext } from "react"
import type { GeneratorPreview } from "./generator/use-password-profile"
import type { ListPlace } from "./main/list-place"
import { type SerializedListPlace, serializeListPlace } from "./view-cache"
import type { View } from "./views"

/** The view the popup was popped out on, handed to the window that opens next. */
interface WindowState {
  view: View
  query: string
  place: SerializedListPlace
  preview?: GeneratorPreview | null
  foldedFolders?: string[]
  openedItem?: string | null
  openedBranch?: string
}
const POPPED_VIEW_KEY = "popup.poppedView:"

/** The popup's size in CSS pixels; a popped-out window is fitted to it. */
export const POPUP_WIDTH = 380
export const POPUP_HEIGHT = 600

/** Whether this page runs in a window of its own rather than as the toolbar popup. */
export const isPoppedOut = new URLSearchParams(location.search).has("window")

/** Closes the toolbar popup; a popped-out window stays open until the user closes it. */
export function closeIfPopup(): void {
  if (!isPoppedOut) window.close()
}

const heldPorts = new Map<string, Browser.runtime.Port>()

/**
 * Holds one runtime port per name open for the lifetime of this popup, even across subview
 * detours (such as unlocking a vault), so closing the popup notifies the background cleanly.
 */
export function holdPopupPort(name: string): void {
  if (!heldPorts.has(name))
    heldPorts.set(name, browser.runtime.connect({ name }))
}

/**
 * Opens the popup's current view in a window of its own and closes the popup. Unlike the popup,
 * the window stays open when another window takes the focus.
 */
export async function popOut(
  view: View,
  query: string,
  place: ListPlace,
  preview: GeneratorPreview | null,
): Promise<void> {
  // Only an opaque handoff key goes in the URL. Two concurrent windows cannot take one another's state.
  const token = crypto.randomUUID()
  const key = POPPED_VIEW_KEY + token
  const state: WindowState = {
    view: withoutItems(view),
    query,
    place: serializeListPlace(place),
    preview,
    foldedFolders: place.foldedFolders && [...place.foldedFolders],
    openedItem: place.openedItem,
    openedBranch: place.openedBranch,
  }
  await browser.storage.session.set({ [key]: state })
  try {
    await browser.windows.create({
      url: `${browser.runtime.getURL("/popup.html")}?window=${token}`,
      type: "popup",
      width: POPUP_WIDTH,
      height: POPUP_HEIGHT,
      focused: true,
    })
  } catch (error) {
    await browser.storage.session.remove(key)
    throw error
  }
  window.close()
}

/** A view's vault without the item lists a list view carries along, which can be long. */
function withoutItems(view: View): View {
  if (!("vault" in view)) return view
  const { id, kind, label, status, error } = view.vault
  return { ...view, vault: { id, kind, label, status, error } }
}

/** The view to open with, once; null when the window was not opened by a pop-out. */
export async function takePoppedView(): Promise<WindowState | null> {
  const token = new URLSearchParams(location.search).get("window")
  if (!token) return null
  const key = POPPED_VIEW_KEY + token
  const stored = await browser.storage.session.get(key)
  if (!stored[key]) return null
  await browser.storage.session.remove(key)
  // Only popOut writes this session key.
  return stored[key] as WindowState
}

/**
 * Sizes the window so its content area matches the popup's, whatever the window frame takes. The
 * toolbar popup belongs to the browser window, which keeps its size.
 */
export async function fitWindow(): Promise<void> {
  const current = await browser.windows.getCurrent()
  if (current.id === undefined || current.type !== "popup") return
  await browser.windows.update(current.id, {
    width: POPUP_WIDTH + (outerWidth - innerWidth),
    height: POPUP_HEIGHT + (outerHeight - innerHeight),
  })
}

/** Pops the current view out; null in a window that is popped out already. */
export const PopOutContext = createContext<(() => void) | null>(null)

export function usePopOut(): (() => void) | null {
  return useContext(PopOutContext)
}
