import { useCallback, useEffect, useState } from "react"
import { type PromptState, VAULTS_CHANGED_KEY } from "@/background/api"
import { isUnsupportedRequest } from "@/components/keyward/errors"
import { callOverlay } from "@/components/keyward/overlay-frame"
import type { Folder, PasskeyUnlockRequest } from "@/lib/providers/types"
import { keptChoicesOf, toggleId, type VaultChoices } from "./selection"

const NO_CHOICES: VaultChoices = { target: null, saveIds: [], updateIds: [] }

export function closePrompt(): void {
  void callOverlay("prompt.close", {}).catch(() => {})
}

/**
 * The login the prompt offers and the vaults chosen for it. The state loads once, and again when
 * a locked prompt's vaults change or `reload` is called, keeping what the user edited and the
 * chosen vaults still offered. Escape closes the prompt, and so does a state the background no
 * longer has.
 */
export function usePromptState() {
  const [state, setState] = useState<PromptState | null>(null)
  const [choices, setChoices] = useState(NO_CHOICES)
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")

  const loadState = useCallback((preserveEdits: boolean) => {
    callOverlay("prompt.state", {}).then((next) => {
      setState(next)
      if (preserveEdits) {
        setChoices((current) => keptChoicesOf(next, current))
        return
      }
      setUsername(next.username)
      setPassword(next.password)
      setChoices(keptChoicesOf(next, NO_CHOICES))
    }, closePrompt)
  }, [])

  useEffect(() => {
    loadState(false)
  }, [loadState])

  useEffect(() => {
    if (state?.mode !== "locked") return
    const onStorage = (changes: Record<string, unknown>, area: string) => {
      if (area === "local" && VAULTS_CHANGED_KEY in changes) loadState(true)
    }
    browser.storage.onChanged.addListener(onStorage)
    return () => browser.storage.onChanged.removeListener(onStorage)
  }, [state?.mode, loadState])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing)
        return
      event.preventDefault()
      closePrompt()
    }
    addEventListener("keydown", onKey)
    return () => removeEventListener("keydown", onKey)
  }, [])

  const changeChoice = <K extends keyof VaultChoices>(
    key: K,
    value: VaultChoices[K],
  ) => setChoices((current) => ({ ...current, [key]: value }))
  const toggleChoice = (key: "saveIds" | "updateIds", id: string) =>
    setChoices((current) => ({ ...current, [key]: toggleId(current[key], id) }))
  return {
    state,
    /** Loads the state again, as after a save that failed for some of the vaults. */
    reload: () => loadState(true),
    target: choices.target,
    setTarget: (target: string | null) => changeChoice("target", target),
    selectedSaveIds: choices.saveIds,
    toggleSaveVault: (id: string) => toggleChoice("saveIds", id),
    selectedUpdateIds: choices.updateIds,
    toggleUpdateVault: (id: string) => toggleChoice("updateIds", id),
    username,
    setUsername,
    password,
    setPassword,
  }
}

/**
 * The folders of the Bitwarden vault a new login is saved to, and the one chosen; none while no
 * single Bitwarden vault is chosen. `supportsNameAndFolder` turns false for a background from
 * before names and folders, which does not know the request and drops the name.
 */
export function useVaultFolders(vaultId: string | null) {
  const [folders, setFolders] = useState<Folder[]>([])
  const [folderId, setFolderId] = useState<string | null>(null)
  const [supportsNameAndFolder, setSupportsNameAndFolder] = useState(true)

  useEffect(() => {
    setFolders([])
    setFolderId(null)
    if (!vaultId) return
    let current = true
    callOverlay("prompt.folders", { vaultId }).then(
      (found) => current && setFolders(found),
      (error) => {
        // Without its folders the login is saved outside every folder.
        if (current && isUnsupportedRequest(error))
          setSupportsNameAndFolder(false)
      },
    )
    return () => {
      current = false
    }
  }, [vaultId])

  return { folders, folderId, setFolderId, supportsNameAndFolder }
}

/** How a locked Bitwarden vault unlocks with a passkey; null while it cannot. */
export function usePasskeyUnlock(
  lockedBitwardenId: string | null,
): PasskeyUnlockRequest | null {
  const [request, setRequest] = useState<PasskeyUnlockRequest | null>(null)

  useEffect(() => {
    setRequest(null)
    if (!lockedBitwardenId) return
    let current = true
    // A background without passkey unlock fails the request, which leaves the button out.
    callOverlay("prompt.passkeyUnlock", { vaultId: lockedBitwardenId }).then(
      (found) => current && setRequest(found),
      () => {},
    )
    return () => {
      current = false
    }
  }, [lockedBitwardenId])

  return request
}
