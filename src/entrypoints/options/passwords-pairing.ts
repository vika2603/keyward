import { useEffectEvent, useLayoutEffect, useRef } from "react"
import { callBackground, VAULTS_CHANGED_KEY } from "@/background/api"
import { notifyError } from "@/components/keyward/notify"
import {
  type PasswordsAccount,
  passwordsAccountsFor,
  passwordsStandingFor,
} from "./passwords-accounts"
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
  onPaired: (target: SignInTarget, accounts: PasswordsAccount[]) => void,
): () => void {
  const waiting = useRef<{ until: number } | null>(null)
  const complete = useEffectEvent(onPaired)
  const server = target?.server
  const endpoints = target?.endpoints
  useLayoutEffect(() => {
    if (server === undefined) return
    const destination = endpoints ? { server, endpoints } : { server }
    const settle = async (popupLeft: boolean) => {
      const wait = waiting.current
      if (!wait) return
      const active = () =>
        waiting.current === wait &&
        Date.now() <= wait.until &&
        document.visibilityState !== "hidden"
      if (!active()) return
      const standing = await passwordsStandingFor(destination)
      if (!active() || (standing === "locked" && !popupLeft)) return
      const accounts =
        standing === "ready" ? await passwordsAccountsFor([destination]) : null
      // Focus and storage events can both reach here. Only the original, still-open form may continue.
      if (!active()) return
      waiting.current = null
      if (accounts) complete(destination, accounts)
    }
    const changed = (changes: Record<string, unknown>, area: string) => {
      if (area === "local" && VAULTS_CHANGED_KEY in changes) void settle(false)
    }
    // The popup takes the focus and gives it back when it closes.
    const focused = () => void settle(true)
    browser.storage.onChanged.addListener(changed)
    window.addEventListener("focus", focused)
    return () => {
      waiting.current = null
      browser.storage.onChanged.removeListener(changed)
      window.removeEventListener("focus", focused)
    }
  }, [server, endpoints])
  return () => {
    if (!target) return
    const wait = { until: Date.now() + PAIRING_WAIT_MS }
    waiting.current = wait
    callBackground("apple.pairInPopup", null).catch((error) => {
      if (waiting.current === wait) waiting.current = null
      notifyError(error)
    })
  }
}
