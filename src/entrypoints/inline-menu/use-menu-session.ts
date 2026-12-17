import { useEffect, useRef, useState } from "react"
import { VAULTS_CHANGED_KEY, type VaultView } from "@/background/api"
import { openConnectPasswords } from "@/components/keyward/connect-passwords"
import { errorMessage } from "@/components/keyward/errors"
import { callOverlay } from "@/components/keyward/overlay-frame"
import { onVaultLock } from "@/lib/popup-session"
import type { MenuState } from "./menu-view"

/** Keeps the menu and its filter in place while the toolbar popup pairs Passwords. */
export function useMenuSession(showNotice: (message: string | null) => void) {
  const [state, setState] = useState<MenuState | null>(null)
  const pairing = useRef(false)

  useEffect(() => {
    const loader = menuLoader(setState, showNotice, () => {
      pairing.current = false
      void callOverlay("menu.focusField", {}).catch(() => {})
    })
    void loader.load(false)
    const refresh = (changes: Record<string, unknown>, area: string) => {
      if (pairing.current && area === "local" && VAULTS_CHANGED_KEY in changes)
        void loader.load(true)
    }
    browser.storage.onChanged.addListener(refresh)
    const stop = onVaultLock(() => {
      loader.cancel()
      setState(null)
      void callOverlay("menu.close", {}).catch(() => {})
    })
    return () => {
      loader.cancel()
      stop()
      browser.storage.onChanged.removeListener(refresh)
    }
  }, [showNotice])

  const connect = (vault: VaultView) => {
    if (vault.needsSetup) {
      void openConnectPasswords()
      void callOverlay("menu.close", {}).catch(() => {})
      return
    }
    pairing.current = vault.kind === "apple"
    void callOverlay("menu.connect", { vaultId: vault.id }).catch((error) => {
      pairing.current = false
      showNotice(errorMessage(error))
    })
  }
  return { state, setState, connect }
}

/** A delayed answer may neither replace a newer one nor reopen a locked menu. */
function menuLoader(
  setState: (state: MenuState) => void,
  showNotice: (message: string | null) => void,
  afterPaired: () => void,
) {
  let generation = 0
  let closed = false
  const cancel = () => {
    closed = true
  }
  const failed = (afterPairing: boolean, error: unknown) => {
    if (!afterPairing) setState({ host: "", kind: "login", vaults: [] })
    showNotice(errorMessage(error))
  }
  async function load(afterPairing: boolean) {
    if (closed) return
    const request = ++generation
    const current = () => request === generation && !closed
    try {
      const next = await callOverlay("menu.state", {})
      if (!current()) return
      if (afterPairing && !appleReady(next)) return
      setState(next)
      if (afterPairing) afterPaired()
    } catch (error) {
      if (current()) failed(afterPairing, error)
    }
  }
  return { cancel, load }
}

function appleReady(state: MenuState): boolean {
  return state.vaults.some(
    (vault) => vault.kind === "apple" && vault.status === "ready",
  )
}
