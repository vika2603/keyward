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
import { onCodeChange, onVaultLock } from "@/lib/popup-session"
import { PAIR_IN_PANEL, SIDE_PANEL_PATH } from "@/lib/side-panel"
import type { MenuState } from "./menu-view"

/** Keeps the menu and its filter in place while the popup pairs or unlocks a vault. */
export function useMenuSession(showNotice: (message: string | null) => void) {
  const [state, setState] = useState<MenuState | null>(null)
  const pairingButton = useRef<HTMLButtonElement | null>(null)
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
    const onPairing = (port: Browser.runtime.Port) => {
      if (
        port.name !== PAIR_IN_PANEL ||
        port.sender?.id !== browser.runtime.id ||
        port.sender.url !== browser.runtime.getURL(SIDE_PANEL_PATH)
      )
        return
      const button = pairingButton.current
      if (!button || button !== document.activeElement) return port.disconnect()
      pairFromButton(button, port)
    }
    browser.runtime.onConnect.addListener(onPairing)
    const stopCodes = onCodeChange(loader.codesChanged)
    const stop = onVaultLock(() => {
      loader.cancel()
      setState(null)
      void callOverlay("menu.close", {}).catch(() => {})
    })
    return () => {
      loader.cancel()
      browser.runtime.onConnect.removeListener(onPairing)
      stopCodes()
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
    const button = document.activeElement
    pairingButton.current =
      vault.kind === "apple" && button instanceof HTMLButtonElement
        ? button
        : null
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
  let codeMenu = false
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
      codeMenu =
        next.kind === "code" &&
        next.vaults.some(
          (vault) => vault.kind === "apple" && vault.status === "ready",
        )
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
    codesChanged: () => {
      if (codeMenu) void load()
    },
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

// Chrome can leave keyboard focus on the clicked extension button when a panel is already open.
// Only that button participates, never the host page, another menu item or the search field.
function pairFromButton(button: HTMLButtonElement, port: Browser.runtime.Port) {
  const keys = (event: KeyboardEvent) => {
    if (
      !event.isTrusted ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !/^(?:[0-9]|Backspace|Escape)$/.test(event.key)
    )
      return
    event.preventDefault()
    event.stopPropagation()
    port.postMessage(event.key)
  }
  const focus = () => port.postMessage("focus")
  const blur = () => port.postMessage("blur")
  button.addEventListener("keydown", keys)
  button.addEventListener("focus", focus)
  button.addEventListener("blur", blur)
  port.onDisconnect.addListener(() => {
    button.removeEventListener("keydown", keys)
    button.removeEventListener("focus", focus)
    button.removeEventListener("blur", blur)
  })
  if (document.hasFocus()) focus()
}
