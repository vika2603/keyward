import type { StoredPasskey } from "@/lib/passkeys/types"
import {
  type CustomField,
  type EditableNote,
  type LoginDetails,
  type NewLogin,
  VaultError,
  type VaultInfo,
  type VaultProvider,
  type Website,
} from "@/lib/providers/types"
import { normalizeSiteInput } from "@/lib/site"
import { otpauthUriOf } from "@/lib/totp"
import type { Providers } from "./providers"

export type TransferOmittedField =
  | "notes"
  | "customFields"
  | "extraUris"
  | "totp"
  | "passkeys"

export interface TransferTarget {
  vault: VaultInfo
  /** Existing login in the target vault with the same site and username, if any. */
  existing: {
    loginId: string
    editable: boolean
  } | null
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

export interface TransferLoginInput {
  sourceVaultId: string
  loginId: string
  targetVaultId: string
  conflict: "create" | "update"
  move: boolean
  folderId: string | null
  importTotp?: boolean
}

export interface TransferLoginResult {
  outcome: "created" | "updated"
  moved: boolean
  totpImported?: boolean
}

export interface NoteTransferTarget {
  vault: VaultInfo
  canMove: boolean
}

export interface NoteTransferTargetsResult {
  targets: NoteTransferTarget[]
  sourceEditable: boolean
}

export interface TransferNoteInput {
  sourceVaultId: string
  noteId: string
  targetVaultId: string
  move: boolean
  folderId: string | null
}

export interface TransferNoteResult {
  moved: boolean
}

const FALLBACK_URL = new URL("https://localhost/")

/** First URI that resolves to a web URL, or null when the login has no web address. */
function primaryUrlOf(uris: readonly string[]): URL | null {
  for (const uri of uris) {
    const parsed = normalizeSiteInput(uri)
    if (parsed) return parsed
  }
  return null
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

function omittedFieldsFor(
  sourceProvider: VaultProvider,
  targetKind: VaultInfo["kind"],
  details: LoginDetails,
): TransferOmittedField[] {
  const omitted: TransferOmittedField[] = []
  if (sourceProvider.kind === "apple" && details.hasCode) omitted.push("totp")
  if (targetKind === "apple") {
    if (details.notes) omitted.push("notes")
    if (details.customFields?.length) omitted.push("customFields")
    if (details.uris.length > 1) omitted.push("extraUris")
    if (details.hasCode && !omitted.includes("totp")) omitted.push("totp")
  }
  const canTransferPasskeys =
    sourceProvider.kind === "bitwarden" &&
    targetKind === "bitwarden" &&
    typeof sourceProvider.passkeys === "function"
  if (details.hasPasskey && !canTransferPasskeys) omitted.push("passkeys")
  return omitted
}

interface SourceLoginPayload {
  name: string
  username: string
  password: string
  uris: Website[]
  notes: string
  totp: string
  customFields: CustomField[]
  reprompt: boolean
  editable: boolean
  fido2Credentials?: StoredPasskey[]
}

async function readSourceLogin(
  provider: VaultProvider,
  vaultId: string,
  loginId: string,
): Promise<SourceLoginPayload> {
  const details = await provider.details(vaultId, loginId, null)
  if (details.secretsWithheld) {
    throw new VaultError(
      "Confirm the master password before transferring this login",
      "bitwarden.reprompt",
    )
  }
  const passkeys = provider.passkeys
    ? await provider.passkeys(vaultId, loginId)
    : []
  const fido2Credentials = passkeys.length ? passkeys : undefined
  if (details.editable && provider.editable) {
    const editable = await provider.editable(vaultId, loginId)
    return {
      name: editable.name,
      username: editable.username,
      password: editable.password,
      uris: editable.uris,
      notes: editable.notes,
      totp: editable.totp,
      customFields: editable.customFields,
      reprompt: editable.reprompt === true,
      editable: true,
      fido2Credentials,
    }
  }
  const credential = await provider.credential(vaultId, loginId, null)
  const uris: Website[] = details.uris
    .filter((uri) => uri.trim() !== "")
    .map((uri) => ({
      uri: normalizeSiteInput(uri)?.origin ?? uri,
      match: null,
    }))
  return {
    name: details.name ?? "",
    username: credential.username,
    password: credential.password,
    uris,
    notes: details.notes ?? "",
    totp: "",
    customFields: details.customFields ?? [],
    reprompt: false,
    editable: details.editable,
    fido2Credentials,
  }
}

/** Lists ready vaults that can receive a copy or move of the given login. */
export async function transferTargets(
  providers: Providers,
  sourceVaultId: string,
  loginId: string,
): Promise<TransferTargetsResult> {
  const sourceVault = await providers.vault(sourceVaultId)
  const sourceProvider = providers.providerOf(sourceVaultId)
  const details = await sourceProvider.details(sourceVaultId, loginId, null)
  if (details.secretsWithheld) {
    return { targets: [], sourceEditable: details.editable }
  }

  const sourceCanDelete =
    details.editable && typeof sourceProvider.remove === "function"
  const savableVaults = (await providers.savable()).filter(
    (vault) => vault.id !== sourceVaultId,
  )

  const targets: TransferTarget[] = []
  for (const targetVault of savableVaults) {
    const targetProvider = providers.providerOf(targetVault.id)
    const savableUrl = savableUrlFor(targetProvider, details.uris)
    if (targetVault.kind === "apple" && !savableUrl) continue
    if (targetVault.kind === "apple" && !details.username.trim()) continue

    const lookupUrl = savableUrl ?? primaryUrlOf(details.uris)
    const found =
      lookupUrl && details.username
        ? await targetProvider
            .findExisting(targetVault.id, lookupUrl, details.username, "")
            .catch(() => null)
        : null
    const existing = found
      ? { loginId: found.loginId, editable: found.editable !== false }
      : null
    const targetConfirmable = targetVault.kind !== "apple" || existing === null
    const canImportTotp =
      sourceVault.kind === "bitwarden" &&
      targetVault.kind === "apple" &&
      details.hasCode &&
      details.editable &&
      savableUrl !== null &&
      targetProvider.codeSetup?.(targetVault.id, savableUrl) === "app" &&
      typeof targetProvider.setUpCode === "function"

    targets.push({
      vault: targetVault,
      existing,
      canMove: sourceCanDelete && targetConfirmable,
      ...(canImportTotp ? { canImportTotp: true } : {}),
      omittedFields: omittedFieldsFor(
        sourceProvider,
        targetVault.kind,
        details,
      ),
    })
  }

  return { targets, sourceEditable: details.editable }
}

/** Copies or moves a login from one ready vault to another. */
export async function transferLogin(
  providers: Providers,
  input: TransferLoginInput,
): Promise<TransferLoginResult> {
  const {
    sourceVaultId,
    loginId,
    targetVaultId,
    conflict,
    move,
    folderId,
    importTotp = false,
  } = input
  if (sourceVaultId === targetVaultId) {
    throw new VaultError(
      "Choose a different vault as the destination",
      "invalidInput",
    )
  }

  const targetVault = (await providers.savable()).find(
    (vault) => vault.id === targetVaultId,
  )
  if (!targetVault) {
    throw new VaultError("The chosen place is not available", "unknownVault")
  }
  const sourceProvider = providers.providerOf(sourceVaultId)
  const targetProvider = providers.providerOf(targetVaultId)
  const source = await readSourceLogin(sourceProvider, sourceVaultId, loginId)

  const uriStrings = source.uris.map((website) => website.uri)
  const targetUrl = savableUrlFor(targetProvider, uriStrings)
  if (targetVault.kind === "apple" && !targetUrl) {
    throw new VaultError(
      "Apple Passwords does not store logins for this host",
      "apple.unsupportedSite",
    )
  }

  const lookupUrl = targetUrl ?? primaryUrlOf(uriStrings)
  const existing =
    lookupUrl && source.username
      ? await targetProvider
          .findExisting(targetVaultId, lookupUrl, source.username, "")
          .catch(() => null)
      : null

  const canDeleteSource =
    source.editable && typeof sourceProvider.remove === "function"
  if (move && !canDeleteSource) {
    throw new VaultError("This login cannot be deleted", "notEditable")
  }
  if (
    move &&
    existing !== null &&
    (targetVault.kind === "apple" || conflict === "update")
  ) {
    throw new VaultError(
      "Cannot move while overwriting an existing login",
      "invalidInput",
    )
  }

  const newLogin: NewLogin = {
    url: targetUrl ?? lookupUrl ?? FALLBACK_URL,
    username: source.username,
    password: source.password,
    details: {
      name: source.name,
      notes: source.notes,
      totp: source.totp,
      customFields: source.customFields,
      folderId: targetVault.kind === "bitwarden" ? folderId : null,
      reprompt: source.reprompt,
      uris: source.uris,
      fido2Credentials:
        targetVault.kind === "bitwarden" ? source.fido2Credentials : undefined,
    },
  }

  let outcome: "created" | "updated"
  if (conflict === "update" && existing) {
    if (existing.editable === false) {
      throw new VaultError("Read-only item", "notEditable")
    }
    await targetProvider.update(targetVaultId, existing.loginId, newLogin)
    outcome = "updated"
  } else if (targetVault.kind === "apple" && existing) {
    await targetProvider.update(targetVaultId, existing.loginId, newLogin)
    outcome = "updated"
  } else {
    await targetProvider.save(targetVaultId, newLogin)
    outcome = "created"
  }

  let totpImported = false
  if (
    importTotp &&
    targetVault.kind === "apple" &&
    targetUrl &&
    source.totp &&
    targetProvider.setUpCode
  ) {
    const otpauthUri = otpauthUriOf(source.totp, {
      issuer: source.name || targetUrl.hostname,
      account: source.username,
    })
    if (otpauthUri) {
      await targetProvider.setUpCode(targetVaultId, null, targetUrl, otpauthUri)
      totpImported = true
    }
  }

  if (move && sourceProvider.remove) {
    await sourceProvider.remove(sourceVaultId, loginId)
    return { outcome, moved: true, ...(totpImported ? { totpImported } : {}) }
  }
  return { outcome, moved: false, ...(totpImported ? { totpImported } : {}) }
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
    details.editable && typeof sourceProvider.remove === "function"
  const targets: NoteTransferTarget[] = (await providers.savable())
    .filter(
      (vault) =>
        vault.id !== sourceVaultId &&
        typeof providers.providerOf(vault.id).saveNote === "function",
    )
    .map((vault) => ({ vault, canMove: sourceCanDelete }))
  return { targets, sourceEditable: details.editable }
}

/** Copies or moves a secure note from one ready vault to another. */
export async function transferNote(
  providers: Providers,
  input: TransferNoteInput,
): Promise<TransferNoteResult> {
  const { sourceVaultId, noteId, targetVaultId, move, folderId } = input
  if (sourceVaultId === targetVaultId) {
    throw new VaultError(
      "Choose a different vault as the destination",
      "invalidInput",
    )
  }
  const targetVault = (await providers.savable()).find(
    (vault) => vault.id === targetVaultId,
  )
  const sourceProvider = providers.providerOf(sourceVaultId)
  const targetProvider = providers.providerOf(targetVaultId)
  if (!targetVault || !targetProvider.saveNote) {
    throw new VaultError("The chosen place is not available", "unknownVault")
  }
  if (!sourceProvider.note) {
    throw new VaultError("This vault does not keep secure notes", "unsupported")
  }

  const details = await sourceProvider.note(sourceVaultId, noteId)
  if (details.withheld) {
    throw new VaultError(
      "Confirm the master password before transferring this note",
      "bitwarden.reprompt",
    )
  }
  if (move && (!details.editable || !sourceProvider.remove)) {
    throw new VaultError("This note cannot be deleted", "notEditable")
  }

  let payload: EditableNote
  if (details.editable && sourceProvider.editableNote) {
    const editable = await sourceProvider.editableNote(sourceVaultId, noteId)
    payload = {
      name: editable.name,
      text: editable.text,
      customFields: editable.customFields,
      folderId,
      reprompt: editable.reprompt === true,
    }
  } else {
    payload = {
      name: details.name,
      text: details.text ?? "",
      customFields: details.customFields ?? [],
      folderId,
      reprompt: false,
    }
  }

  await targetProvider.saveNote(targetVaultId, payload)
  if (move && sourceProvider.remove) {
    await sourceProvider.remove(sourceVaultId, noteId)
    return { moved: true }
  }
  return { moved: false }
}
