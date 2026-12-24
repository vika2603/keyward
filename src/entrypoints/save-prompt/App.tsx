import { useEffect, useId, useRef, useState } from "react"
import type { BackgroundApi } from "@/background/api"
import { useAppearance } from "@/components/keyward/appearance"
import { Details } from "@/components/keyward/details"
import {
  errorCodeOf,
  errorMessage,
  failureMessage,
} from "@/components/keyward/errors"
import {
  callOverlay,
  onOverlayFocus,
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
import { PROMPT_WIDTH } from "@/content/overlay-size"
import { useDelayedNotice } from "@/hooks/use-delayed-notice"
import { t } from "@/lib/i18n"
import type { PasskeyUnlockRequest } from "@/lib/providers/types"
import {
  CredentialFields,
  FolderField,
  LockedVaultUnlock,
  LoginNameField,
  PromptActions,
  PromptHeading,
  PromptSite,
  SaveTargetChoice,
  UpdateVaultChoice,
} from "./prompt-sections"
import { type PromptSelection, promptSelection } from "./selection"
import { useFrameRoom } from "./use-frame-room"
import {
  closePrompt,
  usePasskeyUnlock,
  usePromptState,
  useVaultFolders,
} from "./use-prompt-state"

type UnlockAndSavePayload = BackgroundApi["prompt.unlockAndSave"]["payload"]
type ConfirmPayload = BackgroundApi["prompt.confirm"]["payload"]

/** Pairing hands over to the popup sooner than this, without a confirmation on the Mac. */
const CONFIRM_NOTICE_MS = 350

function submitLabelOf(selection: PromptSelection): string {
  if (selection.update) return t("overlay.prompt.update")
  if (!selection.locked) return t("overlay.prompt.save")
  return selection.lockedBitwardenId
    ? t("overlay.prompt.unlockAndSave")
    : t("overlay.prompt.connectAndSave")
}

/** Asks to save or update a login after the user signed in; shown at the top right of the page. */
export function App() {
  const { language } = useAppearance()
  const card = useRef<HTMLFormElement>(null)
  const titleId = useId()
  const prompt = usePromptState()
  const { state, target, username, password } = prompt
  const [masterPassword, setMasterPassword] = useState("")
  /** The master password the vault refused, marked on its field until it is changed. */
  const [refusedMasterPassword, setRefusedMasterPassword] = useState<
    string | null
  >(null)
  /** The new login's name; empty names it after the site. */
  const [name, setName] = useState("")
  const { minHeight, selectProps, optionsProps } = useFrameRoom()
  const [busy, setBusy] = useState(false)
  // `busy` reaches the buttons only once the prompt renders again, after a second press may be in.
  const running = useRef(false)
  /** Marks the prompt busy; false when it already was, so the press sends nothing. */
  const startRun = () => {
    if (running.current) return false
    running.current = true
    setBusy(true)
    return true
  }
  const endRun = () => {
    running.current = false
    setBusy(false)
  }
  const {
    notice,
    show: showNotice,
    dismiss: dismissNotice,
  } = useOverlayNotice()
  // A prompt shown again in a new page says why the save confirmed in the page before failed.
  const failure = state?.failure
  useEffect(() => {
    if (failure) showNotice(failureMessage(failure))
  }, [failure, showNotice])
  const selection = promptSelection(
    state,
    target,
    prompt.selectedSaveIds,
    prompt.selectedUpdateIds,
  )
  const folders = useVaultFolders(selection.folderVaultId)
  const confirmsOnMac = useDelayedNotice(
    busy && selection.confirmsWithSystem,
    CONFIRM_NOTICE_MS,
  )
  const passkeyUnlock = usePasskeyUnlock(selection.lockedBitwardenId)
  const lockedBitwarden = selection.lockedBitwardenId !== null
  const offersName = selection.namesLogin && folders.supportsNameAndFolder
  const offersFolder = folders.folders.length > 0

  const shown = state !== null && language !== null
  useReportHeight(
    card,
    shown,
    (height) => void callOverlay("prompt.resize", { height }).catch(() => {}),
    minHeight,
  )
  const guardClick = useClickGuard(card, shown)
  // The shortcut that moves the focus into the prompt starts at its first field.
  useEffect(
    () => onOverlayFocus(() => card.current?.querySelector("input")?.focus()),
    [],
  )
  const guarded = (action: () => void) => () =>
    guardClick(action, () => showNotice(t("overlay.prompt.guard")))

  /**
   * Unlocks the chosen locked vault and saves. The prompt stays busy when the save completes, as
   * the prompt then closes; an unlock that hands over to the popup leaves it usable.
   */
  const unlockAndSave = async (
    unlock: Pick<UnlockAndSavePayload, "masterPassword" | "passkey">,
  ) => {
    if (!target) {
      endRun()
      return
    }
    const { completed } = await callOverlay("prompt.unlockAndSave", {
      vaultId: target,
      ...unlock,
      username,
      password,
      name: lockedBitwarden ? name : "",
    })
    if (!completed) endRun()
  }

  /** The save or update as chosen in the prompt's open vaults. */
  const confirmation = (): Omit<ConfirmPayload, "token"> => {
    const { chosenIds } = selection
    return {
      targetId: chosenIds[0] ?? target,
      targetIds: chosenIds.length > 0 ? chosenIds : undefined,
      username,
      password,
      name: selection.namesLogin ? name : "",
      folderId: selection.folderVaultId ? folders.folderId : null,
    }
  }

  const confirm = async () => {
    if (!startRun()) return
    dismissNotice()
    try {
      if (selection.locked) {
        await unlockAndSave({
          masterPassword: lockedBitwarden ? masterPassword : undefined,
        })
        return
      }
      await callOverlay("prompt.confirm", confirmation())
    } catch (error) {
      if (errorCodeOf(error) === "bitwarden.wrongPassword")
        setRefusedMasterPassword(masterPassword)
      showNotice(errorMessage(error))
      endRun()
      // Vaults that saved the login before the failure are no longer offered.
      prompt.reload()
    }
  }

  /**
   * Unlocks the chosen Bitwarden vault with a passkey and saves. Where the page forbids its frames
   * to ask for a passkey, the popup's unlock screen asks instead and the save follows the unlock.
   */
  const unlockWithPasskey = async (request: PasskeyUnlockRequest) => {
    if (!target) return
    if (!startRun()) return
    dismissNotice()
    try {
      const passkey = canAskForPasskey()
        ? await askForUnlockPasskey(request)
        : undefined
      if (passkey === null) {
        endRun()
        return
      }
      await unlockAndSave({ passkey })
    } catch (error) {
      showNotice(errorMessage(error))
      endRun()
    }
  }

  const readyToSubmit =
    Boolean(password) &&
    selection.hasSelection &&
    (!lockedBitwarden || Boolean(masterPassword))
  const canSubmit = !busy && readyToSubmit

  return (
    <div className="p-2" role="dialog" aria-labelledby={titleId}>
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
            <PromptHeading
              id={titleId}
              mode={state.mode}
              onClose={closePrompt}
            />
            <PromptSite host={state.host} />
            <CredentialFields
              username={username}
              onUsernameChange={prompt.setUsername}
              password={password}
              onPasswordChange={prompt.setPassword}
            />
            {selection.update && (
              <UpdateVaultChoice
                vaults={selection.updateVaults}
                checkedIds={prompt.selectedUpdateIds}
                disabled={busy}
                onToggle={prompt.toggleUpdateVault}
              />
            )}
            {selection.locked && (
              <LockedVaultUnlock
                vaults={selection.vaultChoices}
                target={target}
                onTargetChange={prompt.setTarget}
                selectProps={selectProps("vault")}
                asksMasterPassword={lockedBitwarden}
                masterPassword={masterPassword}
                masterPasswordRefused={refusedMasterPassword === masterPassword}
                onMasterPasswordChange={setMasterPassword}
                canUsePasskey={passkeyUnlock !== null}
                disabled={busy}
                onPasskeyUnlock={guarded(() => {
                  if (passkeyUnlock) void unlockWithPasskey(passkeyUnlock)
                })}
              />
            )}
            {selection.saving && (
              // The vault comes first: the fields after it depend on it, so choosing another one
              // does not move the vault picker.
              <div className="flex flex-col gap-3">
                <SaveTargetChoice
                  vaults={selection.saveTargets}
                  multiSave={selection.multiSave}
                  checkedIds={prompt.selectedSaveIds}
                  target={target}
                  disabled={busy}
                  onToggle={prompt.toggleSaveVault}
                  onTargetChange={prompt.setTarget}
                  selectProps={selectProps("vault")}
                />
                {(offersName || offersFolder) && (
                  <Details
                    size="sm"
                    title={t("overlay.prompt.more")}
                    {...optionsProps}
                  >
                    <div className="flex flex-col gap-3 pt-3">
                      {offersName && (
                        <LoginNameField
                          host={state.host}
                          value={name}
                          onChange={setName}
                        />
                      )}
                      {offersFolder && (
                        <FolderField
                          folders={folders.folders}
                          folderId={folders.folderId}
                          onChange={folders.setFolderId}
                          selectProps={selectProps("folder")}
                        />
                      )}
                    </div>
                  </Details>
                )}
              </div>
            )}
            <PromptActions
              submitLabel={submitLabelOf(selection)}
              readyToSubmit={readyToSubmit}
              busy={busy}
              waitingFor={
                confirmsOnMac ? t("overlay.prompt.confirmOnMac") : null
              }
              onNever={guarded(
                () => void callOverlay("prompt.never", {}).catch(() => {}),
              )}
            />
            <OverlayNotice notice={notice} onDismiss={dismissNotice} />
          </>
        )}
      </form>
    </div>
  )
}
