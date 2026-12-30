import type { RecordKind, VaultRecord } from "@/lib/vault-record"
/**
 * The contract every password provider implements. The popup, the in-page menu and the save prompt
 * only use this interface, so adding a password manager means adding one implementation and its
 * connect screen. A provider exposes one or more vaults: Apple Passwords is one vault, each
 * signed-in Bitwarden account is another.
 */

import type { LookupTrace } from "@/lib/diagnostics"
import type { ErrorCode } from "@/lib/error-codes"
import type {
  PasskeyCreateRequest,
  PasskeyDescriptor,
  PasskeyGetRequest,
  PasskeyOption,
  PasskeySaveTarget,
  SerializedCreateResult,
  SerializedGetResult,
  StoredPasskey,
} from "@/lib/passkeys/types"
import type { MatchType } from "@/lib/settings"
import type { SecurityAuditReport } from "./audit"

/** Provider identities used by the UI. Active vaults determine which providers appear. */
export const PROVIDER_NAME_KEYS = {
  apple: "common.applePasswords",
  bitwarden: "common.bitwarden",
} as const

export type ProviderKind = keyof typeof PROVIDER_NAME_KEYS

export type VaultStatus =
  /** Logins can be listed and read. */
  | "ready"
  /** Needs pairing or unlocking first. */
  | "locked"
  /** Cannot be reached at all, for example when the system helper is missing. */
  | "unavailable"

/** A helper may acknowledge the request without confirming that the password changed. */
export interface LoginUpdate {
  loginId: string
  confirmed: boolean
}

export interface VaultInfo {
  id: string
  kind: ProviderKind
  /** An account's email address; the interface names Apple Passwords itself. */
  label: string
  /**
   * The label's parts, such as an email address and the server that tells two accounts with that
   * address apart, for rows with room to put each on a line of its own.
   */
  labelLines?: string[]
  status: VaultStatus
  /** The local snapshot shown by the list, independent of lock state. */
  syncVersion?: string
  /** A stable code only. Do not pass server error text to the vault list. */
  syncError?: ErrorCode
  error?: string
  /** The user is part way through connecting it, as while the Mac shows a pairing code. */
  awaitingUser?: boolean
  /** It cannot connect until a one-time setup outside the browser is done. */
  needsSetup?: boolean
  /**
   * The system asks the user to confirm, with Touch ID or a window of its own, before the vault
   * hands out or stores a password. Left out by a background older than the view.
   */
  confirmsWithSystem?: boolean
  /**
   * Items can be filed in folders that the user creates, renames and deletes. Set by the
   * background from the provider's methods; left out by a background older than the view.
   */
  keepsFolders?: boolean
  /** The credentials editor can hand a verification key to the provider's own app. */
  setsUpCodeInApp?: boolean
}

/**
 * What a provider's vaults keep of a login another vault hands them, declared by each provider so
 * that transfers between vaults follow these instead of naming providers.
 */
export interface VaultTraits {
  /**
   * Keeps a login's name, notes, custom fields, authenticator key and every address; a vault
   * without it keeps the user name and password for one site.
   */
  keepsLoginDetails: boolean
  /** Keeps the passkeys of a login. */
  keepsPasskeys: boolean
  /** Takes a login only with a user name and for an address its `canSave` accepts. */
  needsUsernameAndSite: boolean
  /** Takes a login only with a password; a vault without it keeps one with just a user name. */
  needsPassword: boolean
  /** Keeps one login per site and user name, so saving one it has replaces that login. */
  replacesExisting: boolean
  /** As `VaultInfo.confirmsWithSystem`. */
  confirmsWithSystem: boolean
}

/** Where a Bitwarden item sits; the popup narrows its list by these. */
export interface ItemGrouping {
  /** The organization that owns the item; null for the account's own vault. */
  organizationId: string | null
  folderId: string | null
  collectionReadOnly?: boolean
  collectionIds: string[]
}

/** A vault's organizations, folders and collections by name, for narrowing its list. */
export interface VaultGroups {
  organizations: { id: string; name: string }[]
  folders: { id: string; name: string }[]
  collections: {
    id: string
    organizationId: string
    name: string
    readOnly?: boolean
  }[]
}

/** A login without its password, as lists and menus show it. */
export interface LoginSummary {
  nickname?: string
  color?: string
  changing?: boolean
  /** Unique within its vault. */
  id: string
  username: string
  /** The line under the user name: the site for Apple, the item name for Bitwarden. */
  title: string
  /** The matched saved host on a page, or the first saved host in the vault browser. */
  host?: string
  /** Non-default port of the matched website, separate from the hostname. */
  port?: string
  /** Web addresses for navigation, only on search results. */
  openUrls?: string[]
  /** Every host the login is saved for, from a provider that lists them, when there are several. */
  hosts?: string[]
  /** False when the provider cannot select this entry for a password read. */
  canReadPassword?: boolean
  /** Whether the limited credential editor is available for this login. */
  canUpdatePassword?: boolean
  /** Whether the login is known to give one-time codes. */
  hasCode?: boolean
  /** The login this tab signed in with on the site moments ago, listed first for its code. */
  recent?: boolean
  /** Last account filled on this host, independent of the active tab’s multi-step flow. */
  lastUsed?: boolean
  pinnedFor?: string
  pinned?: boolean
  grouping?: ItemGrouping
  /** Left out by providers without favorites. */
  favorite?: boolean
}

/** Display metadata for one passkey stored on a login item. */
export interface PasskeySummary {
  credentialId: string
  rpId: string
  userName: string
  userDisplayName: string
  creationDate: string
}

/** Display names in the account that owns the item, including the full nested paths. */
export interface ItemLocation {
  folderId?: string
  organizationId?: string
  folder?: string
  organization?: string
  collections: { id: string; name: string }[]
}

/** What the detail view shows of a login. The password and one-time code are read on request. */
export interface LoginDetails {
  attachments?: string[]
  location?: ItemLocation
  username: string
  /** The item name, when the provider keeps one apart from the site. */
  name?: string
  /** Addresses the login is saved for. */
  uris: string[]
  notes?: string
  hasCode: boolean
  /** Whether the login's password and code are left to the provider's own apps, as Bitwarden does for items that ask for the master password again. */
  secretsWithheld: boolean
  /** Whether Keyward can edit and delete the login. */
  editable: boolean
  /** Whether Keyward can replace this login's password even when full editing is unavailable (e.g. Apple Passwords). */
  canUpdatePassword?: boolean
  /** Fields the user added to the login, in their saved order. */
  customFields?: CustomField[]
  /** Whether the user starred the login; left out by providers without favorites. */
  favorite?: boolean
  /** Whether the login keeps a passkey; left out when the provider cannot tell. */
  hasPasskey?: boolean
  /** Saved passkeys on the login, omitted when secrets are withheld or unsupported. */
  passkeys?: PasskeySummary[]
  /** How many earlier passwords the provider keeps for the login; read with `passwordHistory`. */
  pastPasswordCount?: number
  /** Milliseconds since the epoch. */
  created?: number
  modified?: number
  passwordModified?: number
}

/** A field the user added to a login. A hidden field's value is a secret, shown on request. */
export type CustomField =
  | { kind: "text" | "hidden"; name: string; value: string }
  | { kind: "checkbox"; name: string; checked: boolean }
  /** Stands for one of the login's own fields when a page asks for it under this name. */
  | { kind: "linked"; name: string; linkedTo: "username" | "password" }

/** A secure note as lists show it: a named text kept apart from logins. */
export interface NoteSummary {
  recordKind?: RecordKind
  id: string
  name: string
  grouping?: ItemGrouping
  favorite?: boolean
}

export interface NoteDetails {
  restricted?: boolean
  record?: VaultRecord
  attachments?: string[]
  location?: ItemLocation
  name: string
  /** Left out when the note's contents are withheld. */
  text?: string
  customFields?: CustomField[]
  /** Whether the note's contents are left to the provider's own apps, as for logins. */
  withheld: boolean
  editable: boolean
  favorite?: boolean
  /** Milliseconds since the epoch. */
  created?: number
  modified?: number
}

/** A note's fields for a new note or an edit form. */
export interface EditableNote {
  record?: VaultRecord
  name: string
  text: string
  customFields: CustomField[]
  folderId?: string | null
  reprompt?: boolean
  organizationId?: string | null
  collectionIds?: string[]
}

export interface PastPassword {
  password: string
  /** When the password was replaced, in milliseconds since the epoch. */
  replaced?: number
}

export interface OneTimeCode {
  code: string
  /** Seconds each code lasts, when the provider says. */
  period?: number
  /** When the code stops being valid, in milliseconds since the epoch, when the provider says. */
  expiresAt?: number
}

export interface Credential {
  username: string
  password: string
  /** Custom fields that go into the page fields of the same name. */
  fields?: FillField[]
  /** Whether the login has an HTTPS address for this site, so filling on HTTP warns first. */
  hasHttpsUri?: boolean
}

/** A custom field to fill: text for a text field, or the state of a check box. */
export type FillField =
  | { name: string; text: string }
  | { name: string; checked: boolean }

/**
 * A frame of a tab, which one-time codes are listed or filled for. Apple's helper is told the URLs of
 * the frames around it.
 */
export interface FrameRef {
  tabId: number
  frameId: number
}

export interface NewLogin {
  /** Null for a named Bitwarden login without a website. */
  url: URL | null
  username: string
  password: string
  /** The rest of a new login, for providers that keep it; others store the fields above only. */
  details?: NewLoginDetails
}

export interface NewLoginDetails {
  /** Empty to name the login after its site. */
  name: string
  notes: string
  /** An authenticator key, as an edit form takes it; empty for none. */
  totp: string
  customFields: CustomField[]
  folderId: string | null
  reprompt?: boolean
  organizationId?: string | null
  collectionIds?: string[]
  /** Optional full list of websites with match types; overrides the single `url` when creating a login. */
  uris?: Website[]
  /** Optional passkeys to preserve when transferring between Bitwarden vaults. */
  fido2Credentials?: StoredPasskey[]
}

/** The fields shared by entries in the archive and trash. */
export interface InactiveItem {
  recordKind?: RecordKind
  id: string
  kind: "login" | "note"
  name: string
  username?: string
  /** The host of a login's site, for its icon. */
  host?: string
  /** Whether Keyward may restore or delete it. Read-only organization items stay as they are. */
  editable: boolean
  grouping?: ItemGrouping
}

export interface ArchivedItem extends InactiveItem {
  /** Milliseconds since the epoch. */
  archivedAt?: number
}

export interface TrashedItem extends InactiveItem {
  /** Milliseconds since the epoch. */
  deletedAt?: number
}

/** A folder an item can be filed in. */
export interface Folder {
  id: string
  name: string
}

/** A login's web address and how pages are compared with it; null follows the site rules. */
export interface Website {
  uri: string
  match: MatchType | null
}

/** A login's fields as an edit form shows them, secrets included. */
export interface EditableLogin {
  name: string
  username: string
  password: string
  uris: Website[]
  notes: string
  /** The authenticator key as saved: an `otpauth://` URI, a `steam://` key or a base32 secret. */
  totp: string
  customFields: CustomField[]
  folderId?: string | null
  reprompt?: boolean
}

/** New values for a login's fields; fields left out stay as they are. */
export type LoginEdit = Partial<EditableLogin>

/** Evidence from the change form or an explicit selection in this vault. */
export interface LoginSelection {
  loginId?: string
  currentPassword?: string
}

/** An existing login for a page and user name, used to decide between a save and an update prompt. */
export interface ExistingLogin {
  loginId: string
  /** Whether the saved password equals the submitted one; undefined when the provider cannot tell without asking the user. */
  samePassword: boolean | undefined
  /** Only suppress update prompts on ordinary sign-in, never count this as password equality. */
  appendedCode?: boolean
  /**
   * False when Keyward may not change the login, such as an organization's read-only item, so no
   * update is offered for it; missing when it can be changed.
   */
  editable?: boolean
}

/** The matching items from one read of a vault. Passwords can only return logins. */
export interface SearchResults {
  logins: LoginSummary[]
  notes?: NoteSummary[]
}

/** Everything a vault holds, for providers that can list a whole vault. */
export interface VaultContents {
  logins: LoginSummary[]
  notes: NoteSummary[]
  groups?: VaultGroups
  trashed?: TrashedItem[]
  archived?: ArchivedItem[]
}

/**
 * How a vault takes an authenticator key a page offers: into a login the user picks in Keyward,
 * or through the provider's own app, which asks which login gets it.
 */
export type CodeSetup = "login" | "app"

export interface ListOptions {
  /** Optional counters for this lookup. Kept out of wire messages. */
  trace?: LookupTrace
  /**
   * A lookup the user did not ask for, such as the toolbar's count of logins; it does not count as
   * use, so accounts still lock when idle.
   */
  passive?: boolean
  /**
   * The caller does not show which logins have one-time codes. A provider that asks for codes
   * apart from logins, as Passwords does, then leaves that out and answers sooner.
   */
  withoutCodes?: boolean
}

/** What a page needs to ask for a passkey that unlocks an account. */
export interface PasskeyUnlockRequest {
  rpId: string
  /** Base64url credential IDs of the passkeys that unlock the account. */
  credentialIds: string[]
}

/** Exactly one way to unlock the chosen vault, never a provider-specific account ID. */
export type VaultUnlock =
  | { masterPassword: string }
  | {
      passkey: {
        credentialId: string
        prfOutput: Uint8Array<ArrayBuffer> | null
      }
    }

/** A provider that manages idle time for its own sessions. */
export interface IdleLock {
  onChange(listener: () => void): void
  nextIdleLockAt(minutes: number): Promise<number | null>
  lockIdle(minutes: number): Promise<void>
  lockAll(): Promise<void>
}

/** WebAuthn operations restricted to this provider's site-allowed vaults. */
export interface VaultPasskeys {
  hasConfiguredAccounts(): Promise<boolean>
  passkeysForRp(
    rpId: string,
    allowed: readonly PasskeyDescriptor[],
    within: readonly VaultInfo[],
    parentId?: number,
  ): Promise<{ passkeys: PasskeyOption[]; lockedVaults: VaultInfo[] }>
  passkeySaveTargets(
    page: URL,
    within: readonly VaultInfo[],
    parentId?: number,
  ): Promise<{
    saveTargets: PasskeySaveTarget[]
    lockedVaults: VaultInfo[]
  }>
  signPasskey(
    vaultId: string,
    loginId: string,
    credentialId: string,
    request: PasskeyGetRequest,
    within: readonly VaultInfo[],
    parentId?: number,
  ): Promise<SerializedGetResult>
  createPasskey(
    vaultId: string,
    loginId: string | null,
    request: PasskeyCreateRequest,
    within: readonly VaultInfo[],
    parentId?: number,
  ): Promise<SerializedCreateResult>
}

export interface VaultProvider {
  readonly webAuthn?: VaultPasskeys
  readonly idleLock?: IdleLock
  syncAll?(parentId?: number): Promise<void>
  securityAudit?(parentId?: number): Promise<SecurityAuditReport>
  /** Cancel an unlock if the target locked while another vault was reading its password. */
  unlockCheck?(vaultId: string): () => void
  unlockVault?(
    vaultId: string,
    unlock: VaultUnlock,
    parentId?: number,
  ): Promise<void>
  vaultUnlockRequest?(vaultId: string): Promise<PasskeyUnlockRequest | null>
  readonly kind: ProviderKind
  readonly traits: VaultTraits
  /** Whether a vault ID names one of this provider's vaults. */
  ownsVault(vaultId: string): boolean
  vaults(): Promise<VaultInfo[]>
  logins(
    vaultId: string,
    page: URL,
    options?: ListOptions,
  ): Promise<LoginSummary[]>
  /**
   * Logins and notes matching every word of the query, from the same vault snapshot.
   * A provider that can only look up a site answers a query that is a host name.
   */
  search(
    vaultId: string,
    query: string,
    trace?: LookupTrace,
  ): Promise<SearchResults>
  /**
   * Whether a vault that is not open keeps logins for the page; only providers that can tell
   * without opening the vault have it.
   */
  keepsLoginsFor?(
    vaultId: string,
    page: URL,
    parentId?: number,
  ): Promise<boolean>
  /**
   * Reads one login's password; may ask the user to authenticate. `page` is the page the login is
   * read for, which it must match. Null is for a login the user picked in Keyward's own views from
   * the whole vault, as from a search; what is read that way never goes into a page.
   */
  credential(
    vaultId: string,
    loginId: string,
    page: URL | null,
    trace?: LookupTrace,
  ): Promise<Credential>
  /**
   * A login's user name alone, read without asking the user to authenticate: it is filled before
   * the password is asked for, and by itself where the page has no field for a password. Only
   * providers whose `credential` asks have it; the login must match `page` as for `credential`.
   */
  username?(
    vaultId: string,
    loginId: string,
    page: URL,
    trace?: LookupTrace,
  ): Promise<string>
  /** Describes one login; `page` as for `credential`. */
  details(
    vaultId: string,
    loginId: string,
    page: URL | null,
    parentId?: number,
  ): Promise<LoginDetails>
  /** Logins of the frame's page that give one-time codes. */
  codeLogins(
    vaultId: string,
    page: URL,
    frame: FrameRef,
    parentId?: number,
  ): Promise<LoginSummary[]>
  /**
   * The current one-time code of a login; may ask the user to authenticate. `page` as for
   * `credential`; `frame` is the frame the code goes into, and none for Keyward's own views.
   */
  oneTimeCode(
    vaultId: string,
    loginId: string,
    page: URL | null,
    frame?: FrameRef,
    trace?: LookupTrace,
  ): Promise<OneTimeCode>
  /** Earlier passwords of a login, newest first; only providers whose details count them have it. */
  passwordHistory?(
    vaultId: string,
    loginId: string,
    parentId?: number,
  ): Promise<PastPassword[]>
  /** Every login and note of a vault; only providers that can list a whole vault have it. */
  allItems?(vaultId: string, parentId?: number): Promise<VaultContents>
  /** Brings the vault's stored items up to date with the server; only providers that store them have it. */
  refresh?(vaultId: string, parentId?: number): Promise<void>
  note?(
    vaultId: string,
    noteId: string,
    parentId?: number,
  ): Promise<NoteDetails>
  editableNote?(
    vaultId: string,
    noteId: string,
    parentId?: number,
  ): Promise<EditableNote>
  /** Stores a new note; `attempt` names one attempt to store it, as for `save`. */
  saveNote?(
    vaultId: string,
    note: EditableNote,
    attempt?: string,
    parentId?: number,
  ): Promise<void>
  editNote?(
    vaultId: string,
    noteId: string,
    note: EditableNote,
    parentId?: number,
  ): Promise<void>
  /** A login's fields for an edit form; only providers whose details say `editable` have it. */
  editable?(
    vaultId: string,
    loginId: string,
    parentId?: number,
  ): Promise<EditableLogin>
  edit?(
    vaultId: string,
    loginId: string,
    change: LoginEdit,
    parentId?: number,
  ): Promise<void>
  /** Moves a login or note to the trash, where the provider's own apps can restore it. */
  remove?(vaultId: string, itemId: string, parentId?: number): Promise<void>
  /** Decrypted passkeys on a login item, kept inside the background for transfer. */
  passkeys?(vaultId: string, loginId: string): Promise<StoredPasskey[]>
  /** Removes one saved passkey from a login item by credential ID. */
  removePasskey?(
    vaultId: string,
    loginId: string,
    credentialId: string,
    parentId?: number,
  ): Promise<void>
  /** The folders new items can be filed in; only providers with folders have these. */
  folders?(vaultId: string, parentId?: number): Promise<Folder[]>
  /** The organizations, folders, and collections of a vault. */
  groups?(vaultId: string, parentId?: number): Promise<VaultGroups>
  createFolder?(
    vaultId: string,
    name: string,
    parentId?: number,
  ): Promise<Folder>
  renameFolder?(
    vaultId: string,
    folderId: string,
    name: string,
    parentId?: number,
  ): Promise<void>
  deleteFolder?(
    vaultId: string,
    folderId: string,
    parentId?: number,
  ): Promise<void>
  /** Creates a duplicate copy of a login or secure note. */
  clone?(vaultId: string, itemId: string, parentId?: number): Promise<void>
  /** Moves an item into the archive. */
  archive?(vaultId: string, itemId: string, parentId?: number): Promise<void>
  /** Restores an archived item back to the active vault. */
  unarchive?(vaultId: string, itemId: string, parentId?: number): Promise<void>
  /** Opens, for a short while, a login or note that asks for the master password again. */
  passReprompt?(
    vaultId: string,
    itemId: string,
    password: string,
    parentId?: number,
  ): Promise<void>
  /** Takes a login or note out of the trash. */
  restore?(vaultId: string, itemId: string, parentId?: number): Promise<void>
  /** Deletes a login or note in the trash for good. */
  purge?(vaultId: string, itemId: string, parentId?: number): Promise<void>
  /** Adds an organization item to a collection without taking it out of others. */
  addToCollection?(
    vaultId: string,
    itemId: string,
    collectionId: string,
    parentId?: number,
  ): Promise<void>
  removeFromCollection?(
    vaultId: string,
    itemId: string,
    collectionId: string,
    parentId?: number,
  ): Promise<void>
  /** Moves a login or note only if it still belongs to the expected folder. */
  moveToFolder?(
    vaultId: string,
    itemId: string,
    fromFolderId: string | null,
    folderId: string | null,
    parentId?: number,
  ): Promise<void>
  /** Stars a login or note, or takes its star away. */
  setFavorite?(
    vaultId: string,
    itemId: string,
    favorite: boolean,
    parentId?: number,
  ): Promise<void>
  /**
   * How the vault takes an authenticator key for the page, or null when it cannot. A locked vault
   * answers for once it is open, so the user is offered to open it first.
   */
  codeSetup?(vaultId: string, page: URL): CodeSetup | null
  /** Adds an authenticator key to `loginId`, or through the provider's app for an "app" setup. */
  setUpCode?(
    vaultId: string,
    loginId: string | null,
    page: URL,
    uri: string,
    parentId?: number,
  ): Promise<void>
  /** Whether the provider can store a login for this address; a save prompt offers only those that can. */
  canSave(url: URL): boolean
  /** Whether the user told the provider never to save logins for the page's site; a save prompt leaves it out. */
  refusesSaving?(vaultId: string, page: URL): Promise<boolean>
  /**
   * Stores a new login. `attempt` names one attempt to store it that may take several tries, such
   * as a prompt's or a form's Save pressed again after a failure: a provider that can tell whether
   * an earlier try stored the login without a result, as when the reply was lost, stores no second
   * copy.
   */
  save(
    vaultId: string,
    login: NewLogin,
    attempt?: string,
    parentId?: number,
  ): Promise<void>
  /** Changes a password and optionally the username. The login ID can change on rename. */
  update(
    vaultId: string,
    loginId: string,
    login: NewLogin,
    parentId?: number,
  ): Promise<LoginUpdate>
  findExisting(
    vaultId: string,
    page: URL,
    username: string,
    password: string,
    selection?: LoginSelection,
  ): Promise<ExistingLogin | null>
  /** Locks one vault; it needs pairing or unlocking again before use. */
  lock(vaultId: string, parentId?: number): Promise<void>
  lockAll(parentId?: number): Promise<void>
}

/** A failure a request reports to its page by code; providers throw it, or a kind of it, for theirs. */
export class VaultError extends Error {
  constructor(
    message: string,
    readonly code: ErrorCode,
    options?: ErrorOptions,
  ) {
    super(message, options)
  }
}
