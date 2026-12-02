import { KeyRoundIcon, XIcon } from "lucide-react"
import { useCallback, useEffect, useId, useRef, useState } from "react"
import { type PromptState, VAULTS_CHANGED_KEY } from "@/background/api"
import { useAppearance } from "@/components/keyward/appearance"
import { BrandIcon, vaultLabel } from "@/components/keyward/brand-icon"
import { errorMessage, isUnsupportedRequest } from "@/components/keyward/errors"
import { nestedFolderChoices } from "@/components/keyward/folder-tree"
import { useLanguage } from "@/components/keyward/language"
import {
  callOverlay,
  useClickGuard,
  useReportHeight,
} from "@/components/keyward/overlay-frame"
import {
  OverlayNotice,
  useOverlayNotice,
} from "@/components/keyward/overlay-notice"
import {
  askForUnlockPasskey,
  canAskForPasskey,
} from "@/components/keyward/passkey-unlock"
import { SecretInput } from "@/components/keyward/secret-input"
import { SiteIcon } from "@/components/keyward/site-icon"
import { VaultSelect } from "@/components/keyward/vault-select"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { PROMPT_WIDTH } from "@/content/overlay-size"
import { t } from "@/lib/i18n"
import type { PasskeyUnlockRequest } from "@/lib/providers/bitwarden/passkey-login"
import type { Folder } from "@/lib/providers/types"

const NO_FOLDER = "none"
/** Frame height while a dropdown is open, so a folder list is not clipped to the card's height. */
const OPEN_SELECT_MIN_HEIGHT = 480

function promptTitle(mode: PromptState["mode"]): string {
  if (mode === "update") return t("overlay.prompt.updateTitle")
  if (mode === "locked") return t("overlay.prompt.lockedTitle")
  return t("overlay.prompt.saveTitle")
}

function defaultSaveIdsOf(state: PromptState): string[] {
  if (state.defaultTargets && state.defaultTargets.length > 0)
    return state.defaultTargets
  const first = state.defaultTarget ?? state.targets[0]?.id ?? null
  return first ? [first] : []
}

function updateVaultsOf(state: PromptState | null): PromptState["targets"] {
  if (!state) return []
  if (state.updateVaults && state.updateVaults.length > 0)
    return state.updateVaults
  return state.updateVault ? [state.updateVault] : []
}

/** Asks to save or update a login after the user signed in; shown at the top right of the page. */
export function App() {
  useAppearance()
  const language = useLanguage()
  const ids = useId()
  const card = useRef<HTMLFormElement>(null)
  const [state, setState] = useState<PromptState | null>(null)
  const [target, setTarget] = useState<string | null>(null)
  const [selectedSaveIds, setSelectedSaveIds] = useState<string[]>([])
  const [selectedUpdateIds, setSelectedUpdateIds] = useState<string[]>([])
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [masterPassword, setMasterPassword] = useState("")
  const [passkeyUnlock, setPasskeyUnlock] =
    useState<PasskeyUnlockRequest | null>(null)
  /** The new login's name; empty names it after the site. */
  const [name, setName] = useState("")
  const [folders, setFolders] = useState<Folder[]>([])
  const [folderId, setFolderId] = useState<string | null>(null)
  /** A background from before names and folders does not know the folder request, and drops the name. */
  const [supportsNameAndFolder, setSupportsNameAndFolder] = useState(true)
  const [vaultSelectOpen, setVaultSelectOpen] = useState(false)
  const [folderSelectOpen, setFolderSelectOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const {
    notice,
    show: showNotice,
    dismiss: dismissNotice,
  } = useOverlayNotice()

  const selectOpen = vaultSelectOpen || folderSelectOpen
  useReportHeight(
    card,
    state !== null && language !== null,
    (height) => void callOverlay("prompt.resize", { height }).catch(() => {}),
    selectOpen ? OPEN_SELECT_MIN_HEIGHT : 0,
  )
  const clickCounts = useClickGuard(card, state !== null && language !== null)
  const guarded = (action: () => void) => () => {
    if (clickCounts()) action()
    else showNotice(t("overlay.prompt.guard"))
  }

  const loadState = useCallback((preserveEdits: boolean) => {
    callOverlay("prompt.state", {}).then(
      (next) => {
        setState(next)
        if (!preserveEdits) {
          setUsername(next.username)
          setPassword(next.password)
        }
        const initialTarget =
          next.mode === "locked"
            ? (next.lockedVaults[0]?.id ?? null)
            : next.defaultTarget
        setTarget(initialTarget)
        setSelectedSaveIds(defaultSaveIdsOf(next))
        setSelectedUpdateIds(updateVaultsOf(next).map((vault) => vault.id))
      },
      () => void callOverlay("prompt.close", {}).catch(() => {}),
    )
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
      void callOverlay("prompt.close", {}).catch(() => {})
    }
    addEventListener("keydown", onKey)
    return () => removeEventListener("keydown", onKey)
  }, [])

  const update = state?.mode === "update"
  const locked = state?.mode === "locked"
  const updateVaults = updateVaultsOf(state)
  const selectedUpdateVaults = updateVaults.filter((vault) =>
    selectedUpdateIds.includes(vault.id),
  )
  const saveTargets = state?.targets ?? []
  const multiSave = !update && !locked && saveTargets.length > 1
  const selectedSaveVaults = multiSave
    ? saveTargets.filter((vault) => selectedSaveIds.includes(vault.id))
    : saveTargets.filter((vault) => vault.id === target)
  const selectedSaveBitwarden = selectedSaveVaults.filter(
    (vault) => vault.kind === "bitwarden",
  )
  const singleSaveBitwardenId =
    selectedSaveBitwarden.length === 1
      ? (selectedSaveBitwarden[0]?.id ?? null)
      : null
  const vaultChoices = locked ? (state?.lockedVaults ?? []) : saveTargets
  const selectedLockedVault = locked
    ? vaultChoices.find((vault) => vault.id === target)
    : undefined
  const appleTarget = (() => {
    if (update)
      return selectedUpdateVaults.some((vault) => vault.kind === "apple")
    if (locked) return selectedLockedVault?.kind === "apple"
    return selectedSaveVaults.some((vault) => vault.kind === "apple")
  })()
  // A Bitwarden login keeps a name and a folder of its own; Apple names logins after their site.
  const bitwardenTarget = !update && !locked && selectedSaveBitwarden.length > 0
  const lockedBitwarden = locked && selectedLockedVault?.kind === "bitwarden"
  const lockedBitwardenId = lockedBitwarden ? target : null

  const toggleSaveVault = (vaultId: string) => {
    setSelectedSaveIds((current) =>
      current.includes(vaultId)
        ? current.filter((id) => id !== vaultId)
        : [...current, vaultId],
    )
  }

  const toggleUpdateVault = (vaultId: string) => {
    setSelectedUpdateIds((current) =>
      current.includes(vaultId)
        ? current.filter((id) => id !== vaultId)
        : [...current, vaultId],
    )
  }

  const confirm = async () => {
    setBusy(true)
    dismissNotice()
    try {
      if (locked) {
        if (!target) {
          setBusy(false)
          return
        }
        const { completed } = await callOverlay("prompt.unlockAndSave", {
          vaultId: target,
          masterPassword: lockedBitwarden ? masterPassword : undefined,
          username,
          password,
          name: lockedBitwarden ? name : "",
        })
        if (!completed) setBusy(false)
        return
      }
      const chosenIds = update
        ? selectedUpdateIds
        : selectedSaveVaults.map((vault) => vault.id)
      await callOverlay("prompt.confirm", {
        targetId: chosenIds[0] ?? target,
        targetIds: chosenIds.length > 0 ? chosenIds : undefined,
        username,
        password,
        name: bitwardenTarget ? name : "",
        folderId: singleSaveBitwardenId ? folderId : null,
      })
    } catch (error) {
      showNotice(errorMessage(error))
      setBusy(false)
    }
  }

  /**
   * Unlocks the chosen Bitwarden vault with a passkey and saves. Where the page forbids its frames
   * to ask for a passkey, the popup's unlock screen asks instead and the save follows the unlock.
   */
  const unlockWithPasskey = async (request: PasskeyUnlockRequest) => {
    if (!target) return
    setBusy(true)
    dismissNotice()
    try {
      const passkey = canAskForPasskey()
        ? await askForUnlockPasskey(request)
        : undefined
      if (passkey === null) {
        setBusy(false)
        return
      }
      const { completed } = await callOverlay("prompt.unlockAndSave", {
        vaultId: target,
        passkey,
        username,
        password,
        name,
      })
      if (!completed) setBusy(false)
    } catch (error) {
      showNotice(errorMessage(error))
      setBusy(false)
    }
  }

  useEffect(() => {
    setPasskeyUnlock(null)
    if (!lockedBitwardenId) return
    let current = true
    // A background without passkey unlock fails the request, which leaves the button out.
    callOverlay("prompt.passkeyUnlock", { vaultId: lockedBitwardenId }).then(
      (request) => current && setPasskeyUnlock(request),
      () => {},
    )
    return () => {
      current = false
    }
  }, [lockedBitwardenId])

  useEffect(() => {
    setFolders([])
    setFolderId(null)
    if (!singleSaveBitwardenId) return
    let current = true
    callOverlay("prompt.folders", { vaultId: singleSaveBitwardenId }).then(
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
  }, [singleSaveBitwardenId])

  const folderChoices = [
    { value: NO_FOLDER, label: t("overlay.prompt.noFolder") },
    ...nestedFolderChoices(folders).map((folder) => ({
      value: folder.id,
      label: folder.label,
    })),
  ]

  const submitLabel = (() => {
    if (update) return t("overlay.prompt.update")
    if (locked)
      return lockedBitwarden
        ? t("overlay.prompt.unlockAndSave")
        : t("overlay.prompt.connectAndSave")
    return t("overlay.prompt.save")
  })()

  const hasUpdateSelection = update && selectedUpdateVaults.length > 0
  const hasSaveSelection = !update && !locked && selectedSaveVaults.length > 0
  const hasLockedSelection = locked && Boolean(target)
  const canSubmit =
    !busy &&
    Boolean(password) &&
    (hasUpdateSelection || hasSaveSelection || hasLockedSelection) &&
    (!lockedBitwarden || Boolean(masterPassword))

  return (
    <div className="p-2">
      <form
        ref={card}
        style={{ width: PROMPT_WIDTH }}
        className="flex flex-col gap-3 rounded-xl border border-border/80 bg-popover p-3.5 text-popover-foreground shadow-md"
        onSubmit={(event) => {
          event.preventDefault()
          if (canSubmit) guarded(() => void confirm())()
        }}
      >
        {state && language && (
          <>
            <div className="flex items-center gap-2">
              <h1 className="flex-1 text-sm font-medium">
                {promptTitle(state.mode)}
              </h1>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t("overlay.prompt.close")}
                onClick={() =>
                  void callOverlay("prompt.close", {}).catch(() => {})
                }
              >
                <XIcon />
              </Button>
            </div>
            <div className="flex items-center gap-2.5">
              <SiteIcon host={state.host} text={state.host} />
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                {state.host}
              </span>
            </div>
            <div className="flex flex-col gap-2.5">
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">
                  {t("overlay.prompt.username")}
                </span>
                <Input
                  className="text-sm"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  autoComplete="off"
                />
              </label>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor={`${ids}-password`}
                  className="text-xs font-medium text-muted-foreground"
                >
                  {t("overlay.prompt.password")}
                </label>
                <SecretInput
                  id={`${ids}-password`}
                  className="text-sm"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
            </div>
            {update && updateVaults.length === 1 && updateVaults[0] && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <BrandIcon kind={updateVaults[0].kind} />
                <span className="min-w-0">
                  {t("overlay.prompt.willUpdate", {
                    vault: vaultLabel(updateVaults[0]),
                  })}
                </span>
              </p>
            )}
            {update && updateVaults.length > 1 && (
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">
                  {t("overlay.prompt.updateIn")}
                </span>
                <div className="flex flex-col overflow-hidden rounded-lg border border-border/80 bg-card">
                  {updateVaults.map((vault) => {
                    const checked = selectedUpdateIds.includes(vault.id)
                    return (
                      <label
                        key={vault.id}
                        className="flex cursor-pointer items-center gap-2.5 border-t px-2.5 py-2 text-sm first:border-t-0 hover:bg-muted/50"
                      >
                        <Checkbox
                          checked={checked}
                          disabled={busy}
                          onCheckedChange={() => toggleUpdateVault(vault.id)}
                        />
                        <BrandIcon
                          kind={vault.kind}
                          className="size-3.5 shrink-0"
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {vaultLabel(vault)}
                        </span>
                      </label>
                    )
                  })}
                </div>
              </div>
            )}
            {locked && (
              <div className="flex flex-col gap-2.5">
                {vaultChoices.length > 0 && (
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("overlay.prompt.saveTo")}
                    </span>
                    <VaultSelect
                      vaults={vaultChoices}
                      value={target}
                      onChange={setTarget}
                      label={t("overlay.prompt.saveTo")}
                      alignItemWithTrigger={false}
                      onOpenChange={setVaultSelectOpen}
                    />
                  </div>
                )}
                {lockedBitwarden && (
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor={`${ids}-master`}
                      className="text-xs font-medium text-muted-foreground"
                    >
                      {t("overlay.prompt.masterPassword")}
                    </label>
                    <SecretInput
                      id={`${ids}-master`}
                      className="text-sm"
                      value={masterPassword}
                      onChange={(event) =>
                        setMasterPassword(event.target.value)
                      }
                      autoFocus
                    />
                  </div>
                )}
                {lockedBitwarden && passkeyUnlock && (
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    disabled={busy}
                    onClick={guarded(
                      () => void unlockWithPasskey(passkeyUnlock),
                    )}
                  >
                    <KeyRoundIcon />
                    {t("unlock.passkey")}
                  </Button>
                )}
              </div>
            )}
            {!update && !locked && (
              // The vault comes first: the fields after it depend on it, so choosing another one
              // does not move the vault picker.
              <div className="flex flex-col gap-3">
                <div className="flex min-w-0 flex-col gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("overlay.prompt.saveTo")}
                  </span>
                  {multiSave ? (
                    <div className="flex flex-col overflow-hidden rounded-lg border border-border/80 bg-card">
                      {saveTargets.map((vault) => {
                        const checked = selectedSaveIds.includes(vault.id)
                        return (
                          <label
                            key={vault.id}
                            className="flex cursor-pointer items-center gap-2.5 border-t px-2.5 py-2 text-sm first:border-t-0 hover:bg-muted/50"
                          >
                            <Checkbox
                              checked={checked}
                              disabled={busy}
                              onCheckedChange={() => toggleSaveVault(vault.id)}
                            />
                            <BrandIcon
                              kind={vault.kind}
                              className="size-3.5 shrink-0"
                            />
                            <span className="min-w-0 flex-1 truncate">
                              {vaultLabel(vault)}
                            </span>
                          </label>
                        )
                      })}
                    </div>
                  ) : (
                    <VaultSelect
                      vaults={saveTargets}
                      value={target}
                      onChange={setTarget}
                      label={t("overlay.prompt.saveTo")}
                      alignItemWithTrigger={false}
                      onOpenChange={setVaultSelectOpen}
                    />
                  )}
                </div>
                {bitwardenTarget && supportsNameAndFolder && (
                  <label className="flex flex-col gap-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("overlay.prompt.name")}
                    </span>
                    <Input
                      className="text-sm"
                      value={name}
                      placeholder={state.host}
                      onChange={(event) => setName(event.target.value)}
                      autoComplete="off"
                    />
                  </label>
                )}
                {folders.length > 0 && (
                  <div className="flex min-w-0 flex-col gap-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("overlay.prompt.folder")}
                    </span>
                    <Select
                      value={folderId ?? NO_FOLDER}
                      onOpenChange={setFolderSelectOpen}
                      onValueChange={(value) =>
                        setFolderId(value === NO_FOLDER ? null : value)
                      }
                      items={folderChoices}
                    >
                      <SelectTrigger
                        className="w-full min-w-0"
                        aria-label={t("overlay.prompt.folder")}
                      >
                        <SelectValue className="truncate" />
                      </SelectTrigger>
                      <SelectContent alignItemWithTrigger={false}>
                        <SelectGroup>
                          {folderChoices.map((choice) => (
                            <SelectItem key={choice.value} value={choice.value}>
                              {choice.label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
            )}
            {busy && appleTarget && (
              <p className="text-xs text-muted-foreground">
                {t("overlay.prompt.confirmOnMac")}
              </p>
            )}
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="-ml-2 text-xs text-muted-foreground"
                disabled={busy}
                onClick={guarded(
                  () => void callOverlay("prompt.never", {}).catch(() => {}),
                )}
              >
                {t("overlay.prompt.never")}
              </Button>
              <Button type="submit" className="ml-auto" disabled={!canSubmit}>
                {submitLabel}
              </Button>
            </div>
            <OverlayNotice notice={notice} onDismiss={dismissNotice} />
          </>
        )}
      </form>
    </div>
  )
}
