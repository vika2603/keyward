import { useEffect, useEffectEvent, useRef } from "react"
import { callBackground, VAULTS_CHANGED_KEY } from "@/background/api"
import { notifyError } from "@/components/keyward/notify"
import { passwordsStandingFor } from "./passwords-accounts"
import type { SignInTarget } from "./server-picker"

/** How long a sign-in waits for its pairing: reading the code off the Mac and typing it takes less. */
const PAIRING_WAIT_MS = 5 * 60_000

/**
 * Pairs Passwords in the popup for a sign-in the form was asked for with it; the returned function
 * starts that. `onPaired` hears once Passwords lists the server's accounts and the page shows. The
 * wait ends without it when the popup is left unpaired, another server is chosen, or the pairing
 * takes too long, so that a pairing made later for something else signs in to nothing.
 */
export function usePasswordsPairing(
  target: SignInTarget | null,
  onPaired: (target: SignInTarget) => void,
): () => void {
  /** The server whose sign-in waits for the pairing, and until when. */
  const waiting = useRef<{ server: string; until: number } | null>(null)
  const settle = useEffectEvent(async (popupLeft: boolean) => {
    const wait = waiting.current
    if (wait === null) return
    const isOver = target?.server !== wait.server || Date.now() > wait.until
    if (isOver) {
      waiting.current = null
      return
    }
    // A page out of sight goes on when it shows again, which gives it the focus.
    if (document.visibilityState === "hidden") return
    const standing = await passwordsStandingFor(target)
    // The pairing and the popup's closing both come here.
    if (waiting.current !== wait) return
    const stillPairing = standing === "locked" && !popupLeft
    if (stillPairing) return
    waiting.current = null
    if (standing === "ready") onPaired(target)
  })
  useEffect(() => {
    const changed = (changes: Record<string, unknown>, area: string) => {
      if (area === "local" && VAULTS_CHANGED_KEY in changes) void settle(false)
    }
    // The popup takes the focus and gives it back when it closes.
    const focused = () => void settle(true)
    browser.storage.onChanged.addListener(changed)
    window.addEventListener("focus", focused)
    return () => {
      browser.storage.onChanged.removeListener(changed)
      window.removeEventListener("focus", focused)
    }
  }, [])
  return () => {
    if (!target) return
    const wait = { server: target.server, until: Date.now() + PAIRING_WAIT_MS }
    waiting.current = wait
    callBackground("apple.pairInPopup", null).catch((error) => {
      if (waiting.current === wait) waiting.current = null
      notifyError(error)
    })
  }
}
