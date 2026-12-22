import type { ErrorCode } from "@/lib/error-codes"
import {
  type Folder,
  type NewLogin,
  VaultError,
  type VaultInfo,
} from "@/lib/providers/types"
import { getSettings, siteSettingsFor, updateSettings } from "@/lib/settings"
import { siteDomainOf } from "@/lib/site"
import { withoutSavePrompt } from "@/lib/site-rules"
import type { PromptState } from "./api"
import { errorCode } from "./error-code"
import { appendedToFill, isFilledPassword } from "./filled-logins"
import { MAX_PASSWORD_LENGTH, MAX_TEXT_LENGTH } from "./limits"
import { type PromptSession, promptSessions } from "./overlays"
import { frameUrl, sendToFrame } from "./page"
import { endChange } from "./password-change"
import type { Providers } from "./providers"
import { forgetGenerated, pageKeyOf, recallGenerated } from "./recent-generated"
import {
  confirmsSelection,
  recallSignIn,
  rememberUsername,
} from "./recent-usernames"
import { forgetRegistration } from "./registration-draft"
import {
  evaluateReadySubmission,
  type StoredLogin,
  type Submission,
} from "./save-decision"
import {
  defaultTarget,
  defaultTargetsForPage,
  promptTargets,
} from "./save-targets"
import { isPaused } from "./site-pause"

/**
 * The save running from each tab's prompt. Kept in memory only: a worker that stops during a save
 * then leaves no prompt marked as saving.
 */
const runningSaves = new Map<number, Promise<void>>()
/**
 * Tabs whose prompt was not shown again while it saved, each with the code its save failed with
 * once it did: the prompt shows then, and its next state reports the failure, once.
 */
const showsAfterSave = new Map<number, ErrorCode | null>()

/** Whether the tab's prompt is saving the login. */
export function isSaving(tabId: number): boolean {
  return runningSaves.has(tabId)
}

/**
 * Runs `save` for the tab's prompt, unless a save from it is running already: the caller then
 * waits for that one, so a repeated confirm does not store the login twice.
 */
export function saveOnce(
  tabId: number,
  save: () => Promise<void>,
): Promise<void> {
  const running = runningSaves.get(tabId)
  if (running !== undefined) return running
  const started = (async () => {
    try {
      await save()
    } catch (error) {
      if (showsAfterSave.has(tabId)) showsAfterSave.set(tabId, errorCode(error))
      throw error
    } finally {
      runningSaves.delete(tabId)
      if (showsAfterSave.has(tabId)) void showPrompt(tabId).catch(() => {})
    }
  })()
  runningSaves.set(tabId, started)
  return started
}

export interface SubmittedLoginInput {
  username: string
  password: string
  /** Whether `password` was typed into a field for a new password. */
  newPassword?: boolean
  /** Current password submitted beside a new password on a change-password form. */
  currentPassword?: string
  /** The account the page names without a field for it. */
  usernameOnPage?: string
}

/**
 * The password a submission carries and whether it is a new one. A page that clears its field
 * before it submits still carries the generated password Keyward filled on that page.
 */
async function submittedPassword(
  tabId: number,
  page: URL,
  site: string,
  submitted: SubmittedLoginInput,
  username: string,
): Promise<{ password: string; isNewPassword: boolean }> {
  const generated = await recallGenerated(tabId, site)
  const recoveredGenerated =
    !submitted.password &&
    Boolean(username) &&
    generated?.filled === true &&
    generated.pageKey === pageKeyOf(page)
  const password = recoveredGenerated
    ? (generated?.password ?? "")
    : submitted.password
  const isNewPassword =
    submitted.newPassword === true ||
    recoveredGenerated ||
    (Boolean(password) && generated?.password === password)
  return { password, isNewPassword }
}

function exceedsLengthLimits(submitted: SubmittedLoginInput): boolean {
  return (
    submitted.username.length > MAX_TEXT_LENGTH ||
    submitted.password.length > MAX_PASSWORD_LENGTH ||
    (submitted.currentPassword?.length ?? 0) > MAX_PASSWORD_LENGTH
  )
}

/** A password step may echo the selected phone number with formatting. Only use
 * its saved spelling when the password was also filled from that exact login. */
async function submittedUsername(
  tabId: number,
  site: string,
  submitted: SubmittedLoginInput,
): Promise<string> {
  const username = submitted.username.trim()
  // A password change can be for another account. Let the current password
  // identify it when the form has no username, even after a recent sign-in.
  if (submitted.newPassword && submitted.currentPassword)
    return username || submitted.usernameOnPage?.trim() || ""
  if (
    username &&
    (!submitted.password || !username.startsWith("+") || submitted.newPassword)
  )
    return username

  const recent = await recallSignIn(tabId, site)
  if (!username)
    return recent?.username || submitted.usernameOnPage?.trim() || ""
  if (!recent?.login || !confirmsSelection(recent.username, username))
    return username
  const { vaultId, loginId } = recent.login
  const filled = await isFilledPassword(
    tabId,
    site,
    vaultId,
    loginId,
    submitted.password,
  )
  return filled ? recent.username : username
}

/** How the tab's prompt last failed to save while it was not shown; given once. */
function takeSaveFailure(tabId: number): ErrorCode | undefined {
  const failure = showsAfterSave.get(tabId)
  if (!failure) return undefined
  showsAfterSave.delete(tabId)
  return failure
}

/** Starts a prompt session for a submission on the tab's page and shows it. */
async function openPromptSession(
  tabId: number,
  page: URL,
  submission: Submission,
  offer: {
    mode: PromptSession["mode"]
    username: string
    password: string
    update: StoredLogin | null
    updates?: StoredLogin[]
  },
): Promise<void> {
  showsAfterSave.delete(tabId)
  await promptSessions.set({
    tabId,
    frameId: 0,
    token: crypto.randomUUID(),
    overlayFrameId: null,
    mode: offer.mode,
    url: page.href,
    username: offer.username,
    password: offer.password,
    newPassword: submission.isNewPassword,
    currentPassword: submission.currentPassword || undefined,
    update: offer.update,
    updates: offer.updates,
    pendingAutoSave: null,
    saveAttempt: crypto.randomUUID(),
  })
  await showPrompt(tabId)
}

/**
 * Offers to save a submission while no vault for the page is open: only when a locked one could
 * store it, and only with a username or a new password.
 */
async function offerSaveWhileLocked(
  providers: Providers,
  tabId: number,
  page: URL,
  pageVaults: readonly VaultInfo[],
  submission: Submission,
): Promise<void> {
  const canSaveOnceUnlocked = pageVaults.some(
    (vault) =>
      vault.status === "locked" && providers.providerOf(vault.id).canSave(page),
  )
  if (!canSaveOnceUnlocked) return
  if (!submission.username && !submission.isNewPassword) return
  await openPromptSession(tabId, page, submission, {
    mode: "locked",
    username: submission.username,
    password: submission.password,
    update: null,
  })
}

/** Handles a login form the user submitted: offers to save a login no vault has, or to update one. */
export async function onSubmitted(
  providers: Providers,
  tabId: number,
  frameId: number,
  submitted: SubmittedLoginInput,
  knownPage?: URL,
): Promise<void> {
  if (exceedsLengthLimits(submitted)) return
  const page = knownPage ?? (await frameUrl(tabId, frameId))
  if (!page) return
  const settings = await getSettings()
  const siteSettings = siteSettingsFor(settings, page.hostname)
  if (!siteSettings.enabled || (await isPaused(tabId, page.hostname, frameId)))
    return
  const site = siteDomainOf(page.hostname)
  const username = await submittedUsername(tabId, site, submitted)
  const { password, isNewPassword } = await submittedPassword(
    tabId,
    page,
    site,
    submitted,
    username,
  )

  // (U, -, -): step 1 of a two-step login.
  if (!password) {
    if (username) await rememberUsername(tabId, site, username)
    return
  }
  if (!siteSettings.askSave && !siteSettings.askUpdate) return
  if (
    !isNewPassword &&
    (await appendedToFill(tabId, site, page.hostname, password))
  )
    return

  const submission: Submission = {
    username,
    password,
    isNewPassword,
    currentPassword: submitted.currentPassword ?? "",
  }
  const pageVaults = await providers.vaultsForPage(page)
  const readyVaults = pageVaults.filter((vault) => vault.status === "ready")
  if (!readyVaults.length) {
    await offerSaveWhileLocked(providers, tabId, page, pageVaults, submission)
    return
  }

  const decision = await evaluateReadySubmission(
    providers,
    readyVaults,
    settings,
    tabId,
    page,
    submission,
  )
  if (!decision) return
  await openPromptSession(tabId, page, submission, decision)
}

/**
 * Shows a pending prompt in the tab's top frame; called again when a new page there is ready, as
 * long as that page belongs to the site of the login. While the prompt saves, it shows only once
 * the save fails, since a fresh prompt would offer to save the login again.
 */
export async function showPrompt(tabId: number): Promise<void> {
  const session = await promptSessions.get(tabId)
  if (!session) return
  const top = await frameUrl(tabId, 0)
  if (
    !top ||
    siteDomainOf(top.hostname) !== siteDomainOf(new URL(session.url).hostname)
  )
    return
  if (isSaving(tabId)) {
    showsAfterSave.set(tabId, null)
    return
  }
  const token = crypto.randomUUID()
  await promptSessions.set({ ...session, token, overlayFrameId: null })
  await sendToFrame(tabId, 0, { type: "prompt.show", token }).catch(() => {})
}

/** The vaults a save prompt offers: those that can store the login, except any that saved it already. */
async function unsavedTargets(
  providers: Providers,
  session: PromptSession,
): Promise<VaultInfo[]> {
  const savedIds = new Set(session.savedVaultIds ?? [])
  const targets = await promptTargets(providers, new URL(session.url))
  return targets.filter((vault) => !savedIds.has(vault.id))
}

/**
 * What the prompt page shows for the session: the vaults that can still take the login (none
 * that saved it already or that the user told never to save for the site), the locked vaults a
 * locked prompt unlocks, the logins an update prompt changes, and the vaults chosen by default.
 */
export async function promptState(
  providers: Providers,
  session: PromptSession,
): Promise<PromptState> {
  const page = new URL(session.url)
  const pageVaults = await providers.vaultsForPage(page)
  const targets =
    session.mode === "save" ? await unsavedTargets(providers, session) : []
  // A locked prompt that is saving keeps offering the vault it unlocked, so it looks the same
  // when it loads again during the save.
  const promptIsSaving = isSaving(session.tabId)
  const lockedVaults =
    session.mode === "locked"
      ? pageVaults.filter(
          (vault) =>
            (vault.status === "locked" || promptIsSaving) &&
            providers.providerOf(vault.id).canSave(page),
        )
      : []
  const sessionUpdates =
    session.updates ?? (session.update ? [session.update] : [])
  const resolvedUpdateVaults = (
    await Promise.all(
      sessionUpdates.map((item) =>
        providers.vault(item.vaultId).catch(() => null),
      ),
    )
  ).filter((vault): vault is VaultInfo => vault !== null)
  const updateVault = resolvedUpdateVaults[0] ?? null
  const defaultSaveIds =
    session.mode === "save" ? await defaultTargetsForPage(targets, page) : []
  const failure = takeSaveFailure(session.tabId)
  return {
    ...(failure ? { failure } : {}),
    mode: session.mode,
    username: session.username,
    password: session.password,
    host: page.hostname,
    targets,
    detailTargetIds: targets
      .filter((vault) => keepsLoginDetails(providers, vault.id))
      .map((vault) => vault.id),
    defaultTarget: defaultSaveIds[0] ?? (await defaultTarget(targets, page)),
    defaultTargets: defaultSaveIds,
    lockedVaults,
    updateVault,
    updateVaults: resolvedUpdateVaults,
  }
}

/** The folders of a vault the prompt offers; none for a vault it does not offer. */
export async function promptFolders(
  providers: Providers,
  session: PromptSession,
  vaultId: string,
): Promise<Folder[]> {
  const targets = await promptTargets(providers, new URL(session.url))
  if (!targets.some((target) => target.id === vaultId)) return []
  const provider = providers.providerOf(vaultId)
  return provider.folders ? provider.folders(vaultId) : []
}

/** The prompt's login with the username and password the user edited in it. */
export function editedCredentials(
  session: PromptSession,
  overrides: { username?: string; password?: string },
): { username: string; password: string } {
  const username =
    overrides.username !== undefined
      ? overrides.username.trim()
      : session.username
  const password =
    overrides.password !== undefined ? overrides.password : session.password
  if (
    username.length > MAX_TEXT_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH ||
    !password
  )
    throw new VaultError("Invalid credentials", "invalidInput")
  return { username, password }
}

function keepsLoginDetails(providers: Providers, vaultId: string): boolean {
  return providers.providerOf(vaultId).traits.keepsLoginDetails
}

/**
 * `items` with those of vaults the system confirms for last, so the other vaults finish before the
 * system takes the focus for its confirmation.
 */
function systemConfirmedLast<Item extends { vaultId: string }>(
  providers: Providers,
  items: readonly Item[],
): Item[] {
  const confirmsWithSystem = (item: Item) =>
    providers.providerOf(item.vaultId).traits.confirmsWithSystem
  return [
    ...items.filter((item) => !confirmsWithSystem(item)),
    ...items.filter(confirmsWithSystem),
  ]
}

/** Runs the updates of vaults the system confirms for, as Passwords, after the others. */
export function orderedUpdates(
  providers: Providers,
  updates: readonly StoredLogin[],
): StoredLogin[] {
  return systemConfirmedLast(providers, updates)
}

/** What the user chose in a save or update prompt. */
interface PromptChoices {
  name: string
  folderId: string | null
  username?: string
  password?: string
  targetIds?: string[]
}

/**
 * Updates the logins the user chose, Bitwarden before Apple. When one fails after others were
 * updated, the session keeps only the logins not yet updated, so a retry leaves the others alone.
 */
async function updateFromPrompt(
  providers: Providers,
  session: PromptSession,
  sessionUpdates: readonly StoredLogin[],
  login: NewLogin,
  targetIds: readonly string[] | undefined,
): Promise<void> {
  const selectedIds = new Set(
    targetIds ?? sessionUpdates.map((item) => item.vaultId),
  )
  const chosen = orderedUpdates(
    providers,
    sessionUpdates.filter((item) => selectedIds.has(item.vaultId)),
  )
  if (!chosen.length)
    throw new VaultError("The chosen place is not available", "unknownVault")
  const succeeded = new Set<string>()
  try {
    for (const { vaultId, loginId } of chosen) {
      await providers.providerOf(vaultId).update(vaultId, loginId, login)
      succeeded.add(vaultId)
    }
  } catch (error) {
    if (succeeded.size > 0) {
      const remaining = sessionUpdates.filter(
        (item) => !succeeded.has(item.vaultId),
      )
      await promptSessions.set({
        ...session,
        username: login.username,
        password: login.password,
        update: remaining[0] ?? null,
        updates: remaining,
      })
    }
    throw error
  }
}

/**
 * Saves the login to the vaults the user chose, those the system confirms for last, leaving out any
 * that saved it already. When one fails after others saved it, the session records those, so a
 * retry does not save the login there a second time.
 */
async function saveFromPrompt(
  providers: Providers,
  session: PromptSession,
  login: NewLogin,
  targetId: string | null,
  choices: PromptChoices,
): Promise<void> {
  const targets = await promptTargets(providers, login.url)
  let wantedIds: string[] = []
  if (choices.targetIds?.length) wantedIds = choices.targetIds
  else if (targetId) wantedIds = [targetId]
  const uniqueIds = [...new Set(wantedIds)]
  const chosenTargets = uniqueIds
    .map((id) => targets.find((candidate) => candidate.id === id))
    .filter((vault): vault is VaultInfo => vault !== undefined)
  if (!chosenTargets.length)
    throw new VaultError("The chosen place is not available", "unknownVault")
  // The prompt offers a folder only while one chosen vault keeps it.
  const detailTargets = chosenTargets.filter((vault) =>
    keepsLoginDetails(providers, vault.id),
  )
  const savedIds = new Set(session.savedVaultIds ?? [])
  const pending = systemConfirmedLast(
    providers,
    chosenTargets.map((vault) => ({ vaultId: vault.id })),
  ).filter((target) => !savedIds.has(target.vaultId))
  const succeeded: string[] = []
  try {
    for (const { vaultId } of pending) {
      const targetLogin: NewLogin = keepsLoginDetails(providers, vaultId)
        ? {
            ...login,
            details: {
              name: choices.name,
              folderId: detailTargets.length === 1 ? choices.folderId : null,
              notes: "",
              totp: "",
              customFields: [],
            },
          }
        : login
      await providers
        .providerOf(vaultId)
        .save(vaultId, targetLogin, session.saveAttempt)
      succeeded.push(vaultId)
    }
  } catch (error) {
    if (succeeded.length > 0) {
      await promptSessions.set({
        ...session,
        username: login.username,
        password: login.password,
        savedVaultIds: [...savedIds, ...succeeded],
      })
    }
    throw error
  }
}

/**
 * Stores the prompt's login with the user's edits: an update prompt updates the chosen logins it
 * found, a save prompt saves to `choices.targetIds`, or else `targetId`. A confirm while one runs
 * for the tab waits for that one. On success it forgets the tab's generated password and closes
 * the prompt. On failure it rethrows with the prompt left open, and the session records the vaults
 * that took the login already, so a retry skips them.
 */
export async function confirmPrompt(
  providers: Providers,
  session: PromptSession,
  targetId: string | null,
  choices: PromptChoices = {
    name: "",
    folderId: null,
  },
): Promise<void> {
  const { username, password } = editedCredentials(session, choices)
  const login: NewLogin = {
    url: new URL(session.url),
    username,
    password,
    details: {
      name: choices.name,
      folderId: choices.folderId,
      notes: "",
      totp: "",
      customFields: [],
    },
  }
  const sessionUpdates =
    session.updates ?? (session.update ? [session.update] : [])
  await saveOnce(session.tabId, async () => {
    if (sessionUpdates.length > 0) {
      await updateFromPrompt(
        providers,
        session,
        sessionUpdates,
        login,
        choices.targetIds,
      )
    } else {
      await saveFromPrompt(providers, session, login, targetId, choices)
    }
    await forgetGenerated(session.tabId)
    await forgetRegistration(session.tabId)
    await endChange(session.tabId)
    await closePrompt(session.tabId)
  })
}

/** Stops asking to save logins on the prompt's host; the host's other settings stay as they are. */
export async function neverForSite(session: PromptSession): Promise<void> {
  const host = new URL(session.url).hostname
  await updateSettings(({ sites }) => ({
    sites: withoutSavePrompt(sites, host),
  }))
  await closePrompt(session.tabId)
}

/** Ends the tab's prompt session and removes the prompt from the page; a tab that is gone is fine. */
export async function closePrompt(tabId: number): Promise<void> {
  showsAfterSave.delete(tabId)
  await promptSessions.remove(tabId)
  await sendToFrame(tabId, 0, { type: "prompt.close" }).catch(() => {})
}
