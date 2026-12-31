import {
  type LoginDetails,
  VaultError,
  type VaultInfo,
  type VaultProvider,
  type VaultTraits,
} from "@/lib/providers/types"
import { normalizeSiteInput } from "@/lib/site"
import { otpauthUriOf } from "@/lib/totp"
import { parentArg } from "@/lib/trace-method"
import {
  type FullLogin,
  loginCopyOf,
  primaryUrlOf,
  readFullLogin,
  readFullNote,
} from "./full-item"
import type { Providers } from "./providers"
import { VaultSteps } from "./vault-step"

export type TransferOmittedField =
  | "notes"
  | "customFields"
  | "extraUris"
  | "totp"
  | "passkeys"
  | "attachments"

/**
 * What a transfer does with the target's login for the same site and user name: replaces it, lets
 * the user choose between updating it and saving a copy, or saves a copy beside a login Keyward
 * may not change.
 */
export type ExistingLoginChoice = "replace" | "choose" | "copy"

export interface TransferTarget {
  vault: VaultInfo
  /** Existing login in the target vault with the same site and username, if any. */
  existing: {
    loginId: string
    editable: boolean
  } | null
  /** What the transfer does with `existing`; left out without one, and by an older background. */
  onExisting?: ExistingLoginChoice
  /** Whether the copy can be filed in one of the target's folders; left out by an older background. */
  keepsFolders?: boolean
  /** Whether the source login can be safely moved to the trash after transfer. */
  canMove: boolean
  /** Whether the source login's TOTP key can be handed to the Passwords app after transfer. */
  canImportTotp?: boolean
  /** Fields present on the source login that will not transfer to this target. */
  omittedFields: TransferOmittedField[]
}

export interface TransferTargetsResult {
  targets: TransferTarget[]
  sourceEditable: boolean
}

export interface TransferOptions {
  sourceVaultId: string
  targetVaultId: string
  move: boolean
  folderId: string | null
  /** Reuse the attempt on retries so a failed response never leads to a second copy. */
  attempt?: string
}

interface TransferLoginInput extends TransferOptions {
  loginId: string
  conflict: "create" | "update"
  importTotp?: boolean
}

interface TransferNoteInput extends TransferOptions {
  noteId: string
}

export interface TransferLoginResult extends TransferResult {
  outcome: "created" | "updated" | "unconfirmed"
  /** The setup request was sent to the target app, which does not report whether it saved the key. */
  totpSetupRequested?: boolean
}

export interface NoteTransferTarget {
  omitsAttachments?: boolean
  vault: VaultInfo
  canMove: boolean
}

export interface NoteTransferTargetsResult {
  targets: NoteTransferTarget[]
  sourceEditable: boolean
}

export interface TransferResult {
  moved: boolean
  /** Set when the target took the item but the original could not be moved to the trash. */
  originalKept?: boolean
}

export type TransferNoteResult = TransferResult

export function requireDifferentVault(
  sourceVaultId: string,
  targetVaultId: string,
) {
  if (sourceVaultId === targetVaultId)
    throw new VaultError(
      "Choose a different vault as the destination",
      "invalidInput",
    )
}

async function transferProviders(
  providers: Providers,
  { sourceVaultId, targetVaultId }: TransferOptions,
) {
  requireDifferentVault(sourceVaultId, targetVaultId)
  if (!(await providers.savable()).some((vault) => vault.id === targetVaultId))
    throw new VaultError("The chosen place is not available", "unknownVault")
  return {
    source: providers.providerOf(sourceVaultId),
    target: providers.providerOf(targetVaultId),
  }
}

/** First URI accepted by a provider's `canSave` check, or null when none qualifies. */
function savableUrlFor(
  provider: VaultProvider,
  uris: readonly string[],
): URL | null {
  for (const uri of uris) {
    const parsed = normalizeSiteInput(uri)
    if (parsed && provider.canSave(parsed)) return parsed
  }
  return null
}

/** A failed lookup cannot establish that it is safe to create a login and trash the source. */
async function existingLoginIn(
  target: VaultProvider,
  targetVaultId: string,
  url: URL | null,
  username: string,
): Promise<TransferTarget["existing"]> {
  if (!url || !username) return null
  const found = await target.findExisting(targetVaultId, url, username, "")
  return found
    ? { loginId: found.loginId, editable: found.editable !== false }
    : null
}

function existingChoiceOf(
  target: VaultTraits,
  existing: NonNullable<TransferTarget["existing"]>,
): ExistingLoginChoice {
  if (target.replacesExisting) return "replace"
  return existing.editable ? "choose" : "copy"
}

/**
 * Whether the source hands over the login's authenticator key: only a login read from its edit
 * form has it, as `readFullLogin` reads one Keyward may edit.
 */
function givesCodeKey(source: VaultProvider, details: LoginDetails): boolean {
  return details.editable && typeof source.editable === "function"
}

function omittedFieldsFor(
  source: VaultProvider,
  details: LoginDetails,
  target: VaultTraits,
): TransferOmittedField[] {
  const omitted: TransferOmittedField[] = []
  const keepsDetails = target.keepsLoginDetails
  if (!keepsDetails && details.notes) omitted.push("notes")
  if (!keepsDetails && details.customFields?.length)
    omitted.push("customFields")
  if (!keepsDetails && details.uris.length > 1) omitted.push("extraUris")
  const codeKeyTravels = keepsDetails && givesCodeKey(source, details)
  if (details.hasCode && !codeKeyTravels) omitted.push("totp")
  const passkeysTravel =
    target.keepsPasskeys && typeof source.passkeys === "function"
  if (details.hasPasskey && !passkeysTravel) omitted.push("passkeys")
  if (details.attachments?.length) omitted.push("attachments")
  return omitted
}

/** The login being transferred, as its source vault describes it. */
interface TransferSource {
  provider: VaultProvider
  details: LoginDetails
  /** Whether the source login may go to the trash once copied. */
  canDelete: boolean
}

/**
 * Whether the target takes the login's authenticator key through its own app after the copy, as
 * Passwords does for a vault that does not keep the key with the login.
 */
function importsCodeThroughApp(
  source: TransferSource,
  target: VaultProvider,
  targetVaultId: string,
  targetUrl: URL | null,
): boolean {
  if (!targetUrl || !source.details.hasCode) return false
  if (target.traits.keepsLoginDetails || !target.setUpCode) return false
  return (
    givesCodeKey(source.provider, source.details) &&
    target.codeSetup?.(targetVaultId, targetUrl) === "app"
  )
}

/** What a transfer of the login to `vault` would do; null when the vault cannot take it. */
async function transferTargetFor(
  providers: Providers,
  source: TransferSource,
  vault: VaultInfo,
): Promise<TransferTarget | null> {
  const { details } = source
  const target = providers.providerOf(vault.id)
  const savableUrl = savableUrlFor(target, details.uris)
  const refusesLogin =
    target.traits.needsUsernameAndSite &&
    (!savableUrl || !details.username.trim())
  if (refusesLogin) return null

  const existing = await existingLoginIn(
    target,
    vault.id,
    savableUrl ?? primaryUrlOf(details.uris),
    details.username,
  )
  const replacesExisting = existing !== null && target.traits.replacesExisting
  const canImportTotp = importsCodeThroughApp(
    source,
    target,
    vault.id,
    savableUrl,
  )
  return {
    vault,
    existing,
    ...(existing
      ? { onExisting: existingChoiceOf(target.traits, existing) }
      : {}),
    keepsFolders: typeof target.folders === "function",
    canMove: source.canDelete && !replacesExisting,
    ...(canImportTotp ? { canImportTotp: true } : {}),
    omittedFields: omittedFieldsFor(source.provider, details, target.traits),
  }
}

/** Lists ready vaults that can receive a copy or move of the given login. */
export async function transferTargets(
  providers: Providers,
  sourceVaultId: string,
  loginId: string,
): Promise<TransferTargetsResult> {
  const provider = providers.providerOf(sourceVaultId)
  const details = await provider.details(sourceVaultId, loginId, null)
  if (details.secretsWithheld) {
    return { targets: [], sourceEditable: details.editable }
  }

  const source: TransferSource = {
    provider,
    details,
    canDelete:
      !details.attachments?.length &&
      details.editable &&
      typeof provider.remove === "function",
  }
  const savableVaults = (await providers.savable()).filter(
    (vault) => vault.id !== sourceVaultId,
  )
  const targets: TransferTarget[] = []
  for (const vault of savableVaults) {
    // An unavailable destination should not hide the others.
    const target = await transferTargetFor(providers, source, vault).catch(
      () => null,
    )
    if (target) targets.push(target)
  }
  return { targets, sourceEditable: details.editable }
}

/** A checked login transfer: the login read in full and where it goes. */
interface LoginTransfer {
  input: TransferLoginInput
  source: VaultProvider
  target: VaultProvider
  login: FullLogin
  /** The address the target saves the login for, when it accepts one of the login's. */
  targetUrl: URL | null
  /** The address the login is saved and looked up for. */
  url: URL | null
  existing: TransferTarget["existing"]
}

/** Reads the login and checks that the target can take it as the input asks. */
async function prepareLoginTransfer(
  providers: Providers,
  input: TransferLoginInput,
  parentId?: number,
): Promise<LoginTransfer> {
  const { sourceVaultId, loginId, targetVaultId } = input
  const { source, target } = await transferProviders(providers, input)
  const read = await readFullLogin(source, sourceVaultId, loginId, parentId)
  if (read.withheld) {
    throw new VaultError(
      "Confirm the master password before transferring this login",
      "bitwarden.reprompt",
    )
  }

  const login = read.item
  const uriStrings = login.uris.map((website) => website.uri)
  const targetUrl = savableUrlFor(target, uriStrings)
  if (target.traits.needsUsernameAndSite && !targetUrl) {
    throw new VaultError(
      "Apple Passwords does not store logins for this host",
      "apple.unsupportedSite",
    )
  }
  if (target.traits.needsUsernameAndSite && !login.username.trim()) {
    throw new VaultError(
      "Apple Passwords needs a username",
      "apple.emptyUsername",
    )
  }
  const url = targetUrl ?? primaryUrlOf(uriStrings)
  const existing = await existingLoginIn(
    target,
    targetVaultId,
    url,
    login.username,
  )

  if (input.move && (read.hasAttachments || !read.editable || !source.remove)) {
    throw new VaultError("This login cannot be deleted", "notEditable")
  }
  const overwrites =
    existing !== null &&
    (target.traits.replacesExisting || input.conflict === "update")
  if (input.move && overwrites) {
    throw new VaultError(
      "Cannot move while overwriting an existing login",
      "invalidInput",
    )
  }
  return { input, source, target, login, targetUrl, url, existing }
}

/** Saves the login in the target, over its existing login when asked to or when it must. */
async function writeLogin(
  transfer: LoginTransfer,
  parentId?: number,
): Promise<TransferLoginResult["outcome"]> {
  const { existing, target, input } = transfer
  const steps = new VaultSteps(target, input.targetVaultId, parentId)
  const newLogin = loginCopyOf(transfer.login, {
    url: transfer.url,
    folderId: target.folders ? input.folderId : null,
    keepsPasskeys: target.traits.keepsPasskeys,
  })
  const updates =
    existing !== null &&
    (input.conflict === "update" || target.traits.replacesExisting)
  if (!updates) {
    await steps.saveLogin(newLogin, input.attempt)
    return "created"
  }
  if (!existing.editable) throw new VaultError("Read-only item", "notEditable")
  const update = await steps.updateLogin(existing.loginId, newLogin)
  return update.confirmed ? "updated" : "unconfirmed"
}

/** Hands the login's authenticator key to the target's own app; false when there is none to give. */
async function importCodeKey(transfer: LoginTransfer): Promise<boolean> {
  const { login, target, targetUrl, input } = transfer
  const takesKeyThroughApp =
    !target.traits.keepsLoginDetails && target.setUpCode
  if (!targetUrl || !login.totp || !takesKeyThroughApp) return false
  const otpauthUri = otpauthUriOf(login.totp, {
    issuer: login.name || targetUrl.hostname,
    account: login.username,
  })
  if (!otpauthUri) return false
  await target.setUpCode?.(input.targetVaultId, null, targetUrl, otpauthUri)
  return true
}

/** A failed move after a successful copy leaves the original for the user. */
async function trashOriginal(
  source: VaultProvider,
  sourceVaultId: string,
  itemId: string,
): Promise<TransferResult> {
  try {
    await source.remove?.(sourceVaultId, itemId)
    return { moved: true }
  } catch {
    return { moved: false, originalKept: true }
  }
}

/** Copies or moves a login from one ready vault to another. */
export async function transferLogin(
  providers: Providers,
  input: TransferLoginInput,
  parentId?: number,
): Promise<TransferLoginResult> {
  const transfer = await prepareLoginTransfer(providers, input, parentId)
  const outcome = await writeLogin(transfer, parentId)
  if (input.importTotp) {
    // Passwords does not confirm the code was set up or which login received it.
    const requested = await importCodeKey(transfer)
    return requested
      ? { outcome, moved: false, totpSetupRequested: true }
      : { outcome, moved: false }
  }
  if (!input.move || outcome === "unconfirmed") return { outcome, moved: false }
  return {
    outcome,
    ...(await trashOriginal(
      transfer.source,
      input.sourceVaultId,
      input.loginId,
    )),
  }
}

/** Lists other ready vaults that support storing secure notes. */
export async function transferNoteTargets(
  providers: Providers,
  sourceVaultId: string,
  noteId: string,
): Promise<NoteTransferTargetsResult> {
  const sourceProvider = providers.providerOf(sourceVaultId)
  if (!sourceProvider.note) {
    return { targets: [], sourceEditable: false }
  }
  const details = await sourceProvider.note(sourceVaultId, noteId)
  if (details.withheld) {
    return { targets: [], sourceEditable: details.editable }
  }
  const sourceCanDelete =
    !details.attachments?.length &&
    details.editable &&
    typeof sourceProvider.remove === "function"
  const targets: NoteTransferTarget[] = (await providers.savable())
    .filter(
      (vault) =>
        vault.id !== sourceVaultId &&
        typeof providers.providerOf(vault.id).saveNote === "function",
    )
    .map((vault) => ({
      vault,
      canMove: sourceCanDelete,
      ...(details.attachments?.length ? { omitsAttachments: true } : {}),
    }))
  return { targets, sourceEditable: details.editable }
}

/** Copies or moves a secure note from one ready vault to another. */
export async function transferNote(
  providers: Providers,
  input: TransferNoteInput,
  parentId?: number,
): Promise<TransferResult> {
  const { sourceVaultId, noteId, targetVaultId, move, folderId, attempt } =
    input
  const { source, target } = await transferProviders(providers, input)
  if (!target.saveNote)
    throw new VaultError("The chosen place is not available", "unknownVault")
  const read = await readFullNote(source, sourceVaultId, noteId)
  if (read.withheld) {
    throw new VaultError(
      "Confirm the master password before transferring this note",
      "bitwarden.reprompt",
    )
  }
  if (move && (read.hasAttachments || !read.editable || !source.remove)) {
    throw new VaultError("This note cannot be deleted", "notEditable")
  }

  await target.saveNote(
    targetVaultId,
    { ...read.item, folderId },
    attempt,
    ...parentArg(parentId),
  )
  if (!move) return { moved: false }
  return trashOriginal(source, sourceVaultId, noteId)
}
