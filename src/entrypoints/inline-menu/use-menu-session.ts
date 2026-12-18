import { useEffect, useRef, useState } from "react"
import { VAULTS_CHANGED_KEY, type VaultView } from "@/background/api"
import { openConnectPasswords } from "@/components/keyward/connect-passwords"
import { errorMessage } from "@/components/keyward/errors"
import { callOverlay } from "@/components/keyward/overlay-frame"
import { onVaultLock } from "@/lib/popup-session"
import type { MenuState } from "./menu-view"

/** Keeps the menu and its filter in place while the popup pairs or unlocks a vault. */
export function useMenuSession(showNotice: (message: string | null) => void) {
  const [state, setState] = useState<MenuState | null>(null)
  const connecting = useRef<string | null>(null)

  useEffect(() => {
    const loader = menuLoader(setState, showNotice, () => {
      connecting.current = null
      void callOverlay("menu.focusField", {}).catch(() => {})
    })
    void loader.load()
    const refresh = (changes: Record<string, unknown>, area: string) => {
      if (
        connecting.current &&
        area === "local" &&
        VAULTS_CHANGED_KEY in changes
      )
        void loader.load(connecting.current)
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
    connecting.current = vault.id
    void callOverlay("menu.connect", { vaultId: vault.id }).catch((error) => {
      connecting.current = null
      showNotice(errorMessage(error))
    })
  }
  return { state, setState, connect }
}

/** A delayed answer may neither replace a newer one nor reopen a locked menu. */
function menuLoader(
  setState: (state: MenuState) => void,
  showNotice: (message: string | null) => void,
  afterConnected: () => void,
) {
  let generation = 0
  let closed = false
  const cancel = () => {
    closed = true
  }
  async function load(vaultId?: string) {
    if (closed) return
    const request = ++generation
    const current = () => request === generation && !closed
    try {
      const next = await callOverlay("menu.state", {})
      if (!current()) return
      if (
        vaultId &&
        !next.vaults.some(
          (vault) => vault.id === vaultId && vault.status === "ready",
        )
      )
        return
      setState(next)
      if (vaultId) afterConnected()
    } catch (error) {
      if (!current()) return
      if (!vaultId) setState({ host: "", kind: "login", vaults: [] })
      showNotice(errorMessage(error))
    }
  }
  return { cancel, load }
}
