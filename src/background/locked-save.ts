import { diagnostics } from "@/lib/diagnostics"
import {
  type NewLogin,
  type PasskeyUnlockRequest,
  VaultError,
  type VaultInfo,
  type VaultUnlock,
} from "@/lib/providers/types"
import { getSettings } from "@/lib/settings"
import { errorCode } from "./error-code"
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
import { vaultStep } from "./vault-step"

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
  parentId?: number,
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
    diagnostics.context(parentId, page.hostname),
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
  // Only the chosen vault was compared, so at most its own login is to be updated.
  const [update] = decision.updates
  let confirmed = true
  if (update) {
    if (update.vaultId !== vaultId)
      throw new VaultError(
        "The selected vault does not hold that login",
        "unknownLogin",
      )
    confirmed = (
      await vaultStep("vault.updateLogin", target, parentId, () =>
        target.update(vaultId, update.loginId, login),
      )
    ).confirmed
    if (!confirmed)
      diagnostics.log("save.unconfirmed", { parentId, kind: target.kind })
  } else {
    const targets = await promptTargets(providers, page)
    if (!targets.some((candidate) => candidate.id === vaultId))
      throw new VaultError("The chosen place is not available", "unknownVault")
    await vaultStep("vault.saveLogin", target, parentId, () =>
      target.save(vaultId, login, session.saveAttempt),
    )
  }
  if (confirmed) await forgetGenerated(session.tabId)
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

/** Unlock inline when the selected provider supports it, otherwise defer to its connect screen. */
export async function unlockAndSavePrompt(
  providers: Providers,
  session: PromptSession,
  options: {
    vaultId: string
    masterPassword?: string
    passkey?: {
      credentialId: string
      prfOutput: Uint8Array<ArrayBuffer> | null
    }
    username?: string
    password?: string
    name?: string
  },
  parentId?: number,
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
  const provider = providers.providerOf(vault.id)
  const unlock = provider.unlockVault?.bind(provider)
  let answer: VaultUnlock | undefined
  if (options.passkey) answer = { passkey: options.passkey }
  else if (options.masterPassword)
    answer = { masterPassword: options.masterPassword }
  if (isReady || (unlock && answer)) {
    await saveOnce(
      session.tabId,
      async () => {
        if (!isReady && unlock && answer)
          await vaultStep("vault.unlockForSave", provider, parentId, () =>
            unlock(vault.id, answer),
          )
        try {
          await completeDeferredSave(
            providers,
            updated,
            vault.id,
            name,
            parentId,
          )
        } catch (error) {
          await offerReadySave(providers, updated)
          throw error
        }
      },
      diagnostics.context(parentId, page.hostname),
    )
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
  diagnostics.log("save.deferred", {
    parentId,
    host: page.hostname,
    kind: vault.kind,
  })
  return { completed: false }
}

/** The passkey request for this site's selected vault, when supported. */
export async function promptPasskeyUnlock(
  providers: Providers,
  session: PromptSession,
  vaultId: string,
): Promise<PasskeyUnlockRequest | null> {
  const vault = (await providers.vaultsForPage(new URL(session.url))).find(
    (candidate) => candidate.id === vaultId,
  )
  if (!vault) return null
  return providers.providerOf(vault.id).vaultUnlockRequest?.(vault.id) ?? null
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
      diagnostics.log("save.resume", { host: new URL(session.url).hostname })
      await promptSessions.set({ ...session, pendingAutoSave: null })
      await completeDeferredSave(
        providers,
        session,
        pending.vaultId,
        pending.name,
      )
    })
    return true
  } catch (error) {
    diagnostics.log("save.resumeFailed", { error: errorCode(error) })
    // The ready prompt lets the user choose a destination or fix the details.
    return false
  }
}
