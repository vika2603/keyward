import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useState,
} from "react"
import { PAIR_IN_PANEL } from "@/lib/side-panel"

export interface PairingMenu {
  tabId: number
  documentId: string
}

export const PairingMenuContext = createContext<PairingMenu | null>(null)

/** The worker has verified the menu session. Connect only to the exact extension document
 * that requested pairing, and relinquish it as soon as the panel takes the keyboard. */
export function usePairingMenu(ready: boolean, onKey: (key: string) => void) {
  const menu = useContext(PairingMenuContext)
  const [focused, setFocused] = useState(false)
  const handle = useEffectEvent(onKey)
  useEffect(() => {
    if (!menu || !ready || document.hasFocus()) return
    const port = browser.tabs.connect(menu.tabId, {
      documentId: menu.documentId,
      name: PAIR_IN_PANEL,
    })
    const stop = () => {
      setFocused(false)
      window.removeEventListener("focus", stop)
      port.disconnect()
    }
    port.onDisconnect.addListener(() => {
      // The originating menu may already have closed.
      void browser.runtime.lastError
      stop()
    })
    port.onMessage.addListener((key: unknown) => {
      if (key === "focus" || key === "blur") setFocused(key === "focus")
      else if (
        typeof key === "string" &&
        /^(?:[0-9]|Backspace|Escape)$/.test(key)
      )
        handle(key)
    })
    window.addEventListener("focus", stop)
    return stop
  }, [menu, ready])
  return ready && focused
}
