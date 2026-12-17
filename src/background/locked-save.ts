import type { BitwardenProvider } from "@/lib/providers/bitwarden/bitwarden-provider"
import type { PasskeyUnlockRequest } from "@/lib/providers/bitwarden/passkey-login"
import { accountIdOfVault } from "@/lib/providers/bitwarden/vault-id"
import {
  type NewLogin,
  VaultError,
  type VaultInfo,
} from "@/lib/providers/types"
import { getSettings } from "@/lib/settings"
import { type PromptSession, promptSessions } from "./overlays"
import { openPopup } from "./popup-window"
import type { Providers } from "./providers"
import { forgetGenerated } from "./recent-generated"
import { evaluateReadySubmission, submissionOf } from "./save-decision"
import {
  closePrompt,
  editedCredentials,
  isSaving,
  saveOnce,
  showPrompt,
} from "./save-prompt"
import { promptTargets } from "./save-targets"

async function readyVaultsFor(
  providers: Providers,
  page: URL,
): Promise<VaultInfo[]> {
  return (await providers.vaultsForPage(page)).filter(
    (vault) => vault.status === "ready",
  )
}

/** Saves or updates a deferred locked-vault prompt once its target vault is unlocked. */
async function completeDeferredSave(
  providers: Providers,
  session: PromptSession,
  vaultId: string,
  name: string,
): Promise<void> {
  const page = new URL(session.url)
  // Unlocking one vault authorizes a write to that vault only, even when others unlock too.
  const selected = (await readyVaultsFor(providers, page)).find(
    (vault) => vault.id === vaultId,
  )
  if (!selected)
    throw new VaultError("The chosen place is not available", "unknownVault")
  const decision = await evaluateReadySubmission(
    providers,
    [selected],
    await getSettings(),
    session.tabId,
    page,
    submissionOf(session),
  )
  if (!decision) {
    await forgetGenerated(session.tabId)
    await closePrompt(session.tabId)
    return
  }
  const login: NewLogin = {
    url: page,
    username: decision.username,
    password: decision.password,
    details: { name, folderId: null, notes: "", totp: "", customFields: [] },
  }
  const target = providers.providerOf(vaultId)
  if (decision.update) {
    if (decision.update.vaultId !== vaultId)
      throw new VaultError(
        "The selected vault does not hold that login",
        "unknownLogin",
      )
    await target.update(vaultId, decision.update.loginId, login)
  } else {
    const targets = await promptTargets(providers, page)
    if (!targets.some((candidate) => candidate.id === vaultId))
      throw new VaultError("The chosen place is not available", "unknownVault")
    await target.save(vaultId, login, session.saveAttempt)
  }
  await forgetGenerated(session.tabId)
  await closePrompt(session.tabId)
}

/**
 * A locked prompt's session once vaults for its page are ready: a save or an update of the login,
 * or null when a ready vault holds it already.
 */
async function readySessionOf(
  providers: Providers,
  session: PromptSession,
  readyVaults: VaultInfo[],
): Promise<PromptSession | null> {
  const decision = await evaluateReadySubmission(
    providers,
    readyVaults,
    await getSettings(),
    session.tabId,
    new URL(session.url),
    submissionOf(session),
  )
  if (!decision) return null
  return {
    ...session,
    mode: decision.mode,
    username: decision.username,
    password: decision.password,
    update: decision.update,
    updates: decision.updates,
    pendingAutoSave: null,
  }
}

/**
 * Turns a locked prompt whose vault unlocked but whose save failed into the save or update it now
 * is, keeping its frame and token: the prompt keeps the failure's notice, loads the new state and
 * saves on a retry. A prompt closed or replaced meanwhile is left alone.
 */
async function offerReadySave(
  providers: Providers,
  session: PromptSession,
): Promise<void> {
  const current = await promptSessions.get(session.tabId)
  if (current?.token !== session.token) return
  const readyVaults = await readyVaultsFor(providers, new URL(session.url))
  const ready = await readySessionOf(providers, session, readyVaults)
  if (ready) await promptSessions.set(ready)
}

/** How a locked save prompt unlocks a Bitwarden vault itself. */
interface BitwardenUnlock {
  masterPassword?: string
  passkey?: { credentialId: string; prfOutput: Uint8Array<ArrayBuffer> | null }
}

/**
 * Triggers unlocking from a locked save prompt. When a Bitwarden master password or unlock passkey
 * is given, unlocks inline and completes the save immediately; otherwise records the auto-save
 * intent and opens the popup's connect/unlock screen so the save runs as soon as the vault becomes
 * ready.
 */
export async function unlockAndSavePrompt(
  providers: Providers,
  bitwarden: BitwardenProvider,
  session: PromptSession,
  options: BitwardenUnlock & {
    vaultId: string
    username?: string
    password?: string
    name?: string
  },
): Promise<{ completed: boolean }> {
  const page = new URL(session.url)
  const vault = (await providers.vaultsForPage(page)).find(
    (candidate) => candidate.id === options.vaultId,
  )
  if (!vault) throw new VaultError("Unknown vault", "unknownVault")
  const { username, password } = editedCredentials(session, options)
  const updated: PromptSession = {
    ...session,
    username,
    password,
    pendingAutoSave: null,
  }
  const name = options.name ?? ""

  const isReady = vault.status === "ready"
  const unlocksHere =
    vault.kind === "bitwarden" &&
    Boolean(options.masterPassword || options.passkey)
  if (isReady || unlocksHere) {
    await saveOnce(session.tabId, async () => {
      if (!isReady) await unlockBitwarden(bitwarden, vault.id, options)
      try {
        await completeDeferredSave(providers, updated, vault.id, name)
      } catch (error) {
        await offerReadySave(providers, updated)
        throw error
      }
    })
    return { completed: true }
  }

  await promptSessions.set({
    ...updated,
    pendingAutoSave: { vaultId: vault.id, name, folderId: null },
  })
  await openPopup({
    name: "connect",
    kind: vault.kind,
    vaultId: vault.id,
  })
  return { completed: false }
}

async function unlockBitwarden(
  bitwarden: BitwardenProvider,
  vaultId: string,
  unlock: BitwardenUnlock,
): Promise<void> {
  const accountId = accountIdOfVault(vaultId)
  if (!accountId) throw new VaultError("Unknown vault", "unknownVault")
  if (unlock.passkey) {
    const { credentialId, prfOutput } = unlock.passkey
    await bitwarden.unlockWithPasskey(accountId, credentialId, prfOutput)
    return
  }
  if (unlock.masterPassword)
    await bitwarden.unlock(accountId, unlock.masterPassword)
}

/** What a locked save prompt needs to unlock one of its Bitwarden vaults with a passkey; null when it has none. */
export async function promptPasskeyUnlock(
  providers: Providers,
  bitwarden: BitwardenProvider,
  session: PromptSession,
  vaultId: string,
): Promise<PasskeyUnlockRequest | null> {
  const vault = (await providers.vaultsForPage(new URL(session.url))).find(
    (candidate) => candidate.id === vaultId,
  )
  const accountId = vault?.kind === "bitwarden" && accountIdOfVault(vault.id)
  return accountId ? bitwarden.passkeyUnlock(accountId) : null
}

/**
 * Re-evaluates locked prompts whenever vaults become ready: completes pending auto-saves triggered
 * from the prompt, or transitions externally unlocked prompts to save/update (or closes them if
 * the login is already stored unchanged). A prompt that is saving is left to its save.
 */
export async function refreshLockedPrompts(
  providers: Providers,
): Promise<void> {
  const sessions = await promptSessions.all()
  for (const session of sessions) {
    if (session.mode !== "locked" || isSaving(session.tabId)) continue
    await refreshLockedPrompt(providers, session)
  }
}

async function refreshLockedPrompt(
  providers: Providers,
  session: PromptSession,
): Promise<void> {
  const page = new URL(session.url)
  const readyVaults = await readyVaultsFor(providers, page)
  // The prompt can start saving while this waits, so the check repeats after each wait.
  if (!readyVaults.length || isSaving(session.tabId)) return

  if (!(await stillPending(session))) return
  if (await finishPendingSave(providers, session, readyVaults)) return
  const ready = await readySessionOf(providers, session, readyVaults)
  if (isSaving(session.tabId) || !(await stillPending(session))) return
  if (!ready) {
    await closePrompt(session.tabId)
    return
  }
  await promptSessions.set(ready)
  await showPrompt(session.tabId)
}

/** Do not revive the prompt if it was dismissed or replaced while a vault answered. */
async function stillPending(session: PromptSession): Promise<boolean> {
  const current = await promptSessions.get(session.tabId)
  return current?.token === session.token && current.mode === "locked"
}

async function finishPendingSave(
  providers: Providers,
  session: PromptSession,
  readyVaults: VaultInfo[],
): Promise<boolean> {
  const pending = session.pendingAutoSave
  if (!pending || !readyVaults.some((vault) => vault.id === pending.vaultId))
    return false
  try {
    await saveOnce(session.tabId, async () => {
      await promptSessions.set({ ...session, pendingAutoSave: null })
      await completeDeferredSave(
        providers,
        session,
        pending.vaultId,
        pending.name,
      )
    })
    return true
  } catch {
    // The ready prompt lets the user choose a destination or fix the details.
    return false
  }
}
