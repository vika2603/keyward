import {
  type Dispatch,
  type SetStateAction,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { VAULTS_CHANGED_KEY, type VaultView } from "@/background/api"
import { openConnectPasswords } from "@/components/keyward/connect-passwords"
import { errorMessage } from "@/components/keyward/errors"
import { callOverlay } from "@/components/keyward/overlay-frame"
import { onVaultLock } from "@/lib/popup-session"
import type { MenuState } from "./menu-view"

/** Keeps the menu and its filter in place while the popup pairs or unlocks a vault. */
export function useMenuSession(showNotice: (message: string | null) => void) {
  const [state, setState] = useState<MenuState | null>(null)
  const connecting = useRef<VaultView | null>(null)
  /** The Bitwarden vault unlocked from here; its sync may bring logins the first list lacked. */
  const unlockedVaultId = useRef<string | null>(null)
  const [refreshingVaultId, setRefreshingVaultId] = useState<string | null>(
    null,
  )

  useLayoutEffect(() => {
    const loader = menuLoader(setState, showNotice, () => {
      const vault = connecting.current
      if (!vault) return
      connecting.current = null
      if (vault.kind === "bitwarden") unlockedVaultId.current = vault.id
      void callOverlay("menu.focusField", {}).catch(() => {})
    })
    void loader.load()
    let refreshes = 0
    const refresh = (changes: Record<string, unknown>, area: string) => {
      if (area !== "local") return
      if (connecting.current && VAULTS_CHANGED_KEY in changes) {
        const vaultId = connecting.current.id
        const request = ++refreshes
        setRefreshingVaultId(vaultId)
        void loader.load(vaultId).finally(() => {
          if (request === refreshes) setRefreshingVaultId(null)
        })
      } else if (unlockedVaultId.current && VAULTS_CHANGED_KEY in changes)
        void loader.load(unlockedVaultId.current)
      else if (
        "settings" in changes ||
        "generatorOptions" in changes ||
        "generatorChoices" in changes
      )
        loader.settingsChanged()
      else if (
        Object.keys(changes).some((key) => key.startsWith("emailAlias."))
      )
        loader.emailChanged()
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
    connecting.current = vault
    void callOverlay("menu.connect", { vaultId: vault.id }).catch((error) => {
      connecting.current = null
      showNotice(errorMessage(error))
    })
  }
  return { state, setState, connect, refreshingVaultId }
}

/** A delayed answer may neither replace a newer one nor reopen a locked menu. */
function menuLoader(
  setState: Dispatch<SetStateAction<MenuState | null>>,
  showNotice: (message: string | null) => void,
  afterConnected: () => void,
) {
  let generation = 0
  let closed = false
  let revision = 0
  let hasSuggestion = false
  let emailField = false
  const cancel = () => {
    closed = true
  }
  async function load(vaultId?: string) {
    if (closed) return
    const request = ++generation
    let applied = revision
    const current = () => request === generation && !closed
    try {
      let next = await callOverlay(
        "menu.state",
        vaultId ? {} : { part: "initial" },
      )
      if (!current()) return
      if (
        vaultId &&
        !next.vaults.some(
          (vault) => vault.id === vaultId && vault.status === "ready",
        )
      )
        return
      // A rule may have changed while the initial reply was in flight. Never
      // publish that old preview, or wait for an unrelated vault to fix it.
      while ((next.suggestion || next.signupField) && applied !== revision) {
        applied = revision
        const fresh = await callOverlay("menu.state", { part: "suggestion" })
        if (!current() || fresh.host !== next.host) return
        next = { ...next, ...suggestionOf(fresh) }
      }
      emailField = next.signupField === "email"
      hasSuggestion = !!(next.suggestion || next.signupField)
      setState(next)
      if (vaultId) afterConnected()
      if (!next.pendingAccounts) return
      try {
        const more = await callOverlay("menu.state", { part: "accounts" })
        if (!current() || more.host !== next.host) return
        // The user may have regenerated the password while the vaults were loading.
        setState(
          (shown) => shown && { ...shown, ...more, pendingAccounts: false },
        )
      } catch (error) {
        if (current()) showNotice(errorMessage(error))
      }
    } catch (error) {
      if (!current()) return
      if (!vaultId) setState({ host: "", kind: "login", vaults: [] })
      showNotice(errorMessage(error))
    }
  }
  function settingsChanged() {
    revision++
    if (hasSuggestion) void refreshSuggestion()
  }
  async function refreshSuggestion() {
    const request = revision
    const source = generation
    const current = () =>
      !closed && request === revision && source === generation && hasSuggestion
    try {
      const fresh = await callOverlay("menu.state", { part: "suggestion" })
      if (!current() || (!fresh.suggestion && !fresh.signupField)) return
      setState((shown) =>
        shown?.host === fresh.host
          ? { ...shown, ...suggestionOf(fresh) }
          : shown,
      )
    } catch (error) {
      if (current()) showNotice(errorMessage(error))
    }
  }
  return {
    cancel,
    load,
    settingsChanged,
    emailChanged: () => {
      if (emailField) settingsChanged()
    },
  }
}

function suggestionOf({
  restore,
  alias,
  aliasMethods,
  emailAction,
  regenerateOnly,
  rememberRule,
  suggestion,
  sitePassword,
  unfilledPreview,
}: MenuState) {
  return {
    restore,
    alias,
    aliasMethods,
    emailAction,
    regenerateOnly,
    rememberRule,
    suggestion,
    sitePassword,
    unfilledPreview,
  }
}
