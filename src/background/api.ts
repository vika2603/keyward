import type {
  ForwardingService,
  ForwardingSettings,
  SavedForwarding,
} from "@/lib/email-forwarding"
import type { ErrorCode } from "@/lib/error-codes"
import type { FieldChoice, FieldRule } from "@/lib/field-roles"
import type { GeneratorKind } from "@/lib/generator"
import type { Language } from "@/lib/i18n/language"
import { sendRequest } from "@/lib/messaging"
import type {
  PasskeyBridgeOutcome,
  PasskeyCreateRequest,
  PasskeyGetRequest,
  PasskeyOption,
  PasskeyPromptView,
  SerializedGetResult,
} from "@/lib/passkeys/types"
import type { FieldRules } from "@/lib/password-rules"
import type { HelperCheck } from "@/lib/providers/apple/helper-port"
import type { AppleState } from "@/lib/providers/apple/helper-session"
import type { CodeSecondStepMethod } from "@/lib/providers/bitwarden/auth"
import type {
  AccountSummary,
  CrossVaultConflict,
  CrossVaultConflictEntry,
  PendingSignInView,
  SecurityAuditReport,
  SignInOutcome,
} from "@/lib/providers/bitwarden/bitwarden-provider"
import type { PasskeyUnlockRequest } from "@/lib/providers/bitwarden/passkey-login"
import type { CustomEndpoints } from "@/lib/providers/bitwarden/server"
import type {
  ArchivedItem,
  EditableLogin,
  EditableNote,
  FillField,
  Folder,
  LoginDetails,
  LoginEdit,
  LoginSummary,
  NewLoginDetails,
  NoteDetails,
  NoteSummary,
  OneTimeCode,
  PastPassword,
  ProviderKind,
  TrashedItem,
  VaultGroups,
  VaultInfo,
} from "@/lib/providers/types"
import type { MenuTrigger } from "@/lib/settings"
import type { BatchConflictMode, BatchTransferResult } from "./batch-transfer"
import type { MasterPasswordLogin } from "./master-password"
import type { RecentFill } from "./recent-fills"
import type { SaveTarget } from "./save-targets"
import type {
  ExistingLoginChoice,
  NoteTransferTarget,
  NoteTransferTargetsResult,
  TransferLoginResult,
  TransferNoteResult,
  TransferOmittedField,
  TransferTarget,
  TransferTargetsResult,
} from "./transfer"
import type { EncryptedBackupResult } from "./vault-backup-export"

export type {
  BatchConflictMode,
  BatchTransferResult,
  CrossVaultConflict,
  CrossVaultConflictEntry,
  EncryptedBackupResult,
  ExistingLoginChoice,
  NoteTransferTarget,
  NoteTransferTargetsResult,
  SaveTarget,
  TransferLoginResult,
  TransferNoteResult,
  TransferOmittedField,
  TransferTarget,
  TransferTargetsResult,
}

export interface VaultView extends VaultInfo {
  logins: LoginSummary[]
  /**
   * The code of the error that kept a ready vault from listing, next to `error`; left out for an
   * error without one, and by an older background.
   */
  errorCode?: ErrorCode
  /** A vault that is not open keeps logins for the page, as far as it can tell. */
  keepsPageLogins?: boolean
  /** Secure notes, listed only in search results and the whole vault. */
  notes?: NoteSummary[]
  /** Given with the whole vault, by providers that group their items. */
  groups?: VaultGroups
  /** Given with the whole vault, by providers with a trash. */
  trashed?: TrashedItem[]
  /** Given with the whole vault, by providers with an archive. */
  archived?: ArchivedItem[]
}

/** A Bitwarden account that can keep the email forwarding settings. */
export interface ForwardingAccount {
  id: string
  vaultId: string
  label: string
  unlocked: boolean
}

/**
 * Where the email forwarding settings are kept, and what they are: encrypted in a Bitwarden
 * account, null while it is locked, or for the browser session when there is no account.
 */
export type ForwardingView =
  | { keeper: "session"; saved: SavedForwarding }
  | {
      keeper: "bitwarden"
      accounts: ForwardingAccount[]
      account: ForwardingAccount
      saved: SavedForwarding | null
    }

/** A site that asks for a login through the browser's sign-in dialog, with its logins. */
export interface HttpAuthView {
  /** The request the view shows, which answers name. */
  requestId: string
  /** The site's host, with its port when it has one. */
  host: string
  /** Whether the login travels encrypted, over HTTPS. */
  encrypted: boolean
  vaults: VaultView[]
  /** The username of the login the site just refused; null when it asks for the first time. */
  refusedUsername: string | null
}

export type PopupView =
  | { name: "main"; fresh?: boolean }
  | { name: "generator" }
  /** `back` names the view to return to once connected; the main view otherwise. */
  | {
      name: "connect"
      kind: ProviderKind
      vaultId?: string
      /** Close the connection popup to return to the field's still-open menu. */
      fromMenu?: boolean
      back?: "codeSetup" | "httpAuth" | "passkey" | "generator"
    }
  /** The logins for a site that asks for one through the browser's own sign-in dialog. */
  | { name: "httpAuth" }
  /** A WebAuthn passkey sign-in or creation prompt waiting on the user's choice. */
  | { name: "passkey" }
  /** Where an authenticator key picked from a page goes. */
  | { name: "codeSetup" }
  /** A new login for the active page, asked for from the in-page menu. */
  | { name: "add" }

/** Resolved from a right-click request only after checking the live site and vault. */
export type PopupLoginView = (
  | { name: "detail" }
  | { name: "edit" | "editCredentials" }
) & {
  vault: VaultInfo
  login: LoginSummary
}

/** What a field takes: a login, or a one-time code from an authenticator. */
export type FieldKind = "login" | "code"

export interface PageInfo {
  paused?: boolean
  url: string
  host: string
}

export interface HistoryEntry {
  id: string
  value: string
  kind: GeneratorKind
  host: string | null
  at: number
}

/** An entry as versions that kept only passwords store and send it: named `password`, with no kind. */
export type EarlierHistoryEntry = Omit<HistoryEntry, "value" | "kind"> & {
  value?: string
  password?: string
  kind?: GeneratorKind
}

/** An entry of any version, as the current one reads it. */
export function historyEntryOf({
  password,
  ...entry
}: EarlierHistoryEntry): HistoryEntry {
  return {
    ...entry,
    value: entry.value ?? password ?? "",
    kind: entry.kind ?? "password",
  }
}

export interface ContentConfig {
  fieldRoles?: FieldRule[]
  disableFieldFixes?: boolean
  active: boolean
  /** Whether a vault can take an authenticator key, so QR codes under the pointer are read. */
  scanCodes: boolean
  menuTrigger: MenuTrigger
  /**
   * Whether the frame keeps a page's passkey request for the menu while it has login fields.
   */
  takeOverPasskeys: boolean
  /**
   * Whether a vault for the site keeps passkeys, as Bitwarden accounts do, and passkey interception
   * is enabled. When false (e.g. pure Apple Passwords users), modal passkey create/get pass
   * straight through.
   */
  bitwardenPasskeys: boolean
  theme: "system" | "light" | "dark"
  language: Language
}

export interface PromptState {
  mode: "save" | "update" | "locked"
  username: string
  password: string
  host: string
  targets: VaultInfo[]
  /** The targets that keep a new login's name and folder; left out by an older background. */
  detailTargetIds?: string[]
  defaultTarget: string | null
  /** Default vault IDs to pre-select for saving, honoring site rules with multi-vault targets. */
  defaultTargets?: string[]
  /** Locked vaults that can store this login once unlocked. */
  lockedVaults: VaultInfo[]
  /** The vault that holds the login an update replaces. */
  updateVault: VaultInfo | null
  /** Every vault holding a matching login whose password can be updated together. */
  updateVaults?: VaultInfo[]
  /**
   * Why the save confirmed in a page the tab has left since failed, for the prompt shown again
   * after it; given once.
   */
  failure?: ErrorCode
}

export interface SignupOffer {
  identityOnly?: true
  username: boolean
  email?: "plusEmail" | "catchAll" | ForwardingService
}
export interface SignupValues {
  identityOnly?: true
  username?: string
  email?: string
  token: string
}

/** Requests the background answers; `messaging.ts` checks which senders may use each one. */
export type BackgroundApi = {
  "popup.state": {
    /** A lock check asks only for vault status, without reading items or resetting idle timers. */
    payload: null | { statusOnly: true }
    result: { page: PageInfo | null; vaults: VaultView[] }
  }
  "popup.resume": { payload: { host: string }; result: null }
  "popup.pin": {
    payload: { host: string; vaultId: string; loginId: string; pinned: boolean }
    result: null
  }
  "options.rankLogins": { payload: { enabled: boolean }; result: null }
  "options.rememberRecent": {
    payload: { enabled: boolean }
    result: null
  }
  "popup.recent": {
    payload: { action: "list" | "clear" }
    result: { enabled: boolean; entries: (RecentFill & { vault: VaultInfo })[] }
  }
  "popup.takeView": { payload: null; result: PopupView | PopupLoginView }
  /** The site waiting for a login through the browser's sign-in dialog; null once it stopped. */
  "popup.httpAuth": { payload: null; result: HttpAuthView | null }
  /** Signs in to the waiting site with a login of its own. */
  "popup.answerHttpAuth": {
    payload: { requestId: string; vaultId: string; loginId: string }
    result: null
  }
  /** Signs in to the waiting site with a login the user typed. */
  "popup.answerTypedHttpAuth": {
    payload: { requestId: string; username: string; password: string }
    result: null
  }
  /** Leaves the waiting site to the browser's own sign-in dialog. */
  "popup.declineHttpAuth": { payload: null; result: null }
  /** Active WebAuthn passkey prompt waiting on the user's choice, or null once settled. */
  "popup.passkey": { payload: null; result: PasskeyPromptView | null }
  /** Signs the pending WebAuthn get request with the chosen Bitwarden passkey. */
  "popup.answerPasskeyGet": {
    payload: { vaultId: string; loginId: string; credentialId: string }
    result: null
  }
  /** Creates and saves a passkey for the pending WebAuthn create request in Bitwarden. */
  "popup.answerPasskeyCreate": {
    payload: { vaultId: string; loginId?: string | null }
    result: null
  }
  /** Hands the pending WebAuthn request off to native browser / Apple Passwords. */
  "popup.fallbackPasskey": { payload: null; result: null }
  /** Cancels the pending WebAuthn request (rejects with NotAllowedError). */
  "popup.cancelPasskey": { payload: null; result: null }
  /** Every login and note of each vault that can list itself whole, for browsing in the popup. */
  "popup.allItems": { payload: null; result: VaultView[] }
  /** Logins of the whole vault matching the query, per vault. */
  "popup.search": {
    payload: { query: string; scope?: string }
    result: VaultView[]
  }
  /**
   * The popup's reads below take any login of the vault, as a search finds them; what they return
   * stays in the popup or goes to the clipboard, never into a page.
   */
  "popup.copyPassword": {
    payload: { vaultId: string; loginId: string }
    result: null
  }
  /** Copies text the popup shows; a secret is cleared from the clipboard after a while. */
  "popup.copyText": {
    payload: { text: string; secret?: boolean }
    result: null
  }
  "popup.details": {
    payload: { vaultId: string; loginId: string }
    result: LoginDetails
  }
  /**
   * The active page's host and the login's own, when the login is not offered on the page; null
   * when it is, or when there is no web page or the login names no site.
   */
  "popup.pageLink": {
    payload: { vaultId: string; loginId: string }
    result: { pageHost: string; loginHost: string } | null
  }
  /** Adds a site rule that makes the login's site and the active page's host share logins. */
  "popup.linkToPage": {
    payload: { vaultId: string; loginId: string }
    result: null
  }
  "popup.revealPassword": {
    payload: { vaultId: string; loginId: string }
    result: { password: string }
  }
  "popup.oneTimeCode": {
    payload: { vaultId: string; loginId: string }
    result: OneTimeCode
  }
  "popup.note": {
    payload: { vaultId: string; noteId: string }
    result: NoteDetails
  }
  /** A note's fields for the edit view, when its details say it is editable. */
  "popup.editableNote": {
    payload: { vaultId: string; noteId: string }
    result: EditableNote
  }
  /** Vaults a new secure note can be saved to. */
  "popup.noteTargets": { payload: null; result: VaultInfo[] }
  "popup.saveNote": {
    payload: {
      vaultId: string
      note: EditableNote
      /**
       * Names this note's attempt to be saved, the same for each Save of the form, so a Save
       * pressed again after a failure does not store it twice; left out by an older view.
       */
      attempt?: string
    }
    result: null
  }
  "popup.editNote": {
    payload: { vaultId: string; noteId: string; note: EditableNote }
    result: null
  }
  /** Moves a note to the provider's trash. */
  "popup.removeNote": {
    payload: { vaultId: string; noteId: string }
    result: null
  }
  /** A login's earlier passwords, when its details count them. */
  "popup.passwordHistory": {
    payload: { vaultId: string; loginId: string }
    result: PastPassword[]
  }
  /** A login's fields for the edit view, when its details say it is editable. */
  "popup.editable": {
    payload: { vaultId: string; loginId: string }
    result: EditableLogin
  }
  "popup.editLogin": {
    payload: { vaultId: string; loginId: string; change: LoginEdit }
    result: null
  }
  /**
   * Replaces a login's password, and its username when one is given, including providers without
   * full editing such as Apple Passwords. Gives the login's ID afterwards, which changes with the
   * username for Apple Passwords; an older background answers null.
   */
  "popup.updatePassword": {
    payload: {
      vaultId: string
      loginId: string
      password: string
      username?: string
    }
    result: { loginId: string } | null
  }
  /**
   * Hands an authenticator key, an `otpauth://` URI or a setup key, to a login's vault. Apple
   * Passwords opens on the Mac and asks which login of the site gets it.
   */
  "popup.setUpLoginCode": {
    payload: { vaultId: string; loginId: string; key: string }
    result: null
  }
  /** Other ready vaults that can receive a copy or move of a login. */
  "popup.transferTargets": {
    payload: { vaultId: string; loginId: string }
    result: TransferTargetsResult
  }
  /** Copies or moves a login from one ready vault to another. */
  "popup.transferLogin": {
    payload: {
      sourceVaultId: string
      loginId: string
      targetVaultId: string
      conflict: "create" | "update"
      move: boolean
      folderId?: string | null
      importTotp?: boolean
      /**
       * Names this attempt to store the copy, the same for each try, so a retry after a failure
       * does not store it twice; left out by an older view.
       */
      attempt?: string
    }
    result: TransferLoginResult
  }
  /** Other ready vaults that can receive a copy or move of a secure note. */
  "popup.transferNoteTargets": {
    payload: { vaultId: string; noteId: string }
    result: NoteTransferTargetsResult
  }
  /** Copies or moves a secure note from one ready vault to another. */
  "popup.transferNote": {
    payload: {
      sourceVaultId: string
      noteId: string
      targetVaultId: string
      move: boolean
      folderId?: string | null
      /**
       * Names this attempt to store the copy, the same for each try, so a retry after a failure
       * does not store it twice; left out by an older view.
       */
      attempt?: string
    }
    result: TransferNoteResult
  }
  /** Opens, for a short while, an item that asks for the master password again. */
  "popup.passReprompt": {
    payload: { vaultId: string; itemId: string; password: string }
    result: null
  }
  /** Takes a login or note out of the trash. */
  "popup.restoreItem": {
    payload: { vaultId: string; itemId: string }
    result: null
  }
  /** Deletes a login or note in the trash for good. */
  "popup.purgeItem": {
    payload: { vaultId: string; itemId: string }
    result: null
  }
  "popup.addToCollection": {
    payload: { vaultId: string; itemId: string; collectionId: string }
    result: null
  }
  "popup.removeFromCollection": {
    payload: { vaultId: string; itemId: string; collectionId: string }
    result: null
  }
  "popup.moveToFolder": {
    payload: {
      vaultId: string
      itemId: string
      fromFolderId: string | null
      folderId: string | null
    }
    result: null
  }
  /** Stars a login or a note, or takes its star away. */
  "popup.setFavorite": {
    payload: { vaultId: string; itemId: string; favorite: boolean }
    result: null
  }
  /** Moves a login to the provider's trash. */
  "popup.removeLogin": {
    payload: { vaultId: string; loginId: string }
    result: null
  }
  /** Removes one saved passkey from a login item. */
  "popup.removePasskey": {
    payload: { vaultId: string; loginId: string; credentialId: string }
    result: null
  }
  /** Copies the password of one login over that of another login, in another vault or the same one. */
  "popup.syncConflict": {
    payload: {
      sourceVaultId: string
      sourceLoginId: string
      targetVaultId: string
      targetLoginId: string
    }
    result: null
  }
  /** Folders of an unlocked vault, accessible from options and popup pages. */
  "options.vaultFolders": {
    payload: { vaultId: string }
    result: Folder[]
  }
  /** Batch copies or moves a folder (or whole vault) between unlocked Bitwarden accounts. */
  "options.batchTransfer": {
    payload: {
      sourceVaultId: string
      targetVaultId: string
      folderId: string
      includeSubfolders: boolean
      conflict: BatchConflictMode
      move: boolean
    }
    result: BatchTransferResult
  }
  /** Exports an unlocked Bitwarden vault as a passphrase-encrypted JSON backup. */
  "options.exportEncryptedBackup": {
    payload: { vaultId: string; passphrase: string }
    result: EncryptedBackupResult
  }
  /** Where a login for the typed site can be saved; `unsupported` cannot store that site. */
  "popup.saveTargets": {
    payload: { site: string }
    result: {
      targets: SaveTarget[]
      defaultTarget: string | null
      unsupported: VaultInfo[]
    }
  }
  /** The authenticator key picked from a page: what it is for and where it can go. */
  "popup.codeSetup": {
    payload: null
    result: {
      host: string
      issuer?: string
      account?: string
      /** Whether the Passwords app can take the key for this site; it asks for the login itself. */
      apple: boolean
      /** The vaults whose app takes the key, as `apple` tells; left out by an older background. */
      appVaultIds?: string[]
      /** Open vaults that take the key into a login picked here, with their logins for the site. */
      vaults: VaultView[]
      /** Vaults that could take the key once paired or unlocked. */
      locked: VaultInfo[]
    }
  }
  /** Stores the picked key: in a Bitwarden login, or through the Passwords app. */
  "popup.setUpCode": {
    payload: { vaultId: string; loginId?: string }
    result: null
  }
  /** Locks one Bitwarden account, or ends the Apple pairing. */
  "popup.lock": { payload: { vaultId: string }; result: null }
  /** Locks every account and ends the Apple pairing, as the lock-all shortcut does. */
  "popup.lockAll": { payload: null; result: null }
  /** Forces a fresh sync of all unlocked Bitwarden vaults. */
  "popup.syncAll": { payload: null; result: null }
  /** Runs a local password hygiene audit across unlocked Bitwarden vaults. */
  "popup.securityAudit": { payload: null; result: SecurityAuditReport }
  /**
   * On-demand HIBP k-anonymity breach check for a saved login's password. `password` is that
   * password when the popup has read it already, so the vault is not asked for it again.
   */
  "popup.checkBreach": {
    payload: { vaultId: string; loginId: string; password?: string }
    result: { count: number }
  }
  /** The email forwarding settings of the account `accountId`, or of the first account. */
  "generator.forwarding": {
    payload: { accountId?: string }
    result: ForwardingView
  }
  "generator.saveForwarding": {
    payload: {
      accountId?: string
      service: ForwardingService
      settings: ForwardingSettings
    }
    result: null
  }
  /** Creates a forwarded email alias via the user's configured forwarding service API. */
  "generator.forwardedEmail": {
    payload: { service: ForwardingService; accountId?: string }
    result: { alias: string }
  }
  "popup.saveLogin": {
    payload: {
      vaultId: string
      site: string
      username: string
      password: string
      /** The rest of the login, for a vault that keeps it. */
      details?: NewLoginDetails
      /**
       * Names this login's attempt to be saved, the same for each Save of the form, so a Save
       * pressed again after a failure does not store it twice; left out by an older view.
       */
      attempt?: string
    }
    result: null
  }
  /** The folders a new item can be filed in, for a vault that has folders. */
  "popup.folders": { payload: { vaultId: string }; result: Folder[] }
  /** Organizations, folders, and collections of a vault. */
  "popup.groups": { payload: { vaultId: string }; result: VaultGroups }
  "popup.createFolder": {
    payload: { vaultId: string; name: string }
    result: Folder
  }
  "popup.renameFolder": {
    payload: { vaultId: string; folderId: string; name: string }
    result: null
  }
  "popup.deleteFolder": {
    payload: { vaultId: string; folderId: string }
    result: null
  }
  "popup.cloneItem": {
    payload: { vaultId: string; itemId: string }
    result: null
  }
  "popup.archiveItem": {
    payload: { vaultId: string; itemId: string }
    result: null
  }
  "popup.unarchiveItem": {
    payload: { vaultId: string; itemId: string }
    result: null
  }
  /** Opens the toolbar popup from the welcome page, once a vault is connected. */
  "welcome.openPopup": { payload: null; result: null }
  "apple.state": { payload: null; result: AppleState }
  "apple.startPairing": { payload: { restart: boolean }; result: AppleState }
  /**
   * Whether the browser reaches the helper: starts it on a port of its own for its hello, so
   * nothing shows on the Mac, and leaves the session and the Passwords switch alone.
   */
  "apple.checkSetup": { payload: null; result: HelperCheck }
  "apple.submitCode": { payload: { code: string }; result: AppleState }
  /** Opens the Passwords app, searching for a site when one is given. */
  "apple.openPasswordsApp": { payload: { site?: string }; result: null }
  /** Opens the Passwords app's form for a new password with the site filled in. */
  "apple.openNewPasswordSheet": { payload: { site: string }; result: null }
  "bitwarden.accounts": { payload: null; result: AccountSummary[] }
  "bitwarden.unlock": {
    payload: { accountId: string; password: string }
    result: null
  }
  /**
   * The logins other vaults keep for the account's own sign-in, whose password is its master
   * password; a vault that is not open lists none.
   */
  "bitwarden.masterPasswordLogins": {
    payload: { accountId: string }
    result: MasterPasswordLogin[]
  }
  /** Unlocks an account with the master password a vault keeps; the vault may ask the user first. */
  "bitwarden.unlockFromVault": {
    payload: { accountId: string; vaultId: string; loginId: string }
    result: null
  }
  "bitwarden.signOut": { payload: { accountId: string }; result: null }
  /** What a page needs to ask for a passkey that unlocks the account; null when it has none. */
  "bitwarden.passkeyUnlock": {
    payload: { accountId: string }
    result: PasskeyUnlockRequest | null
  }
  /** Unlocks an account with the PRF output of a passkey set up for vault encryption. */
  "bitwarden.unlockWithPasskey": {
    payload: {
      accountId: string
      /** Base64url, as the browser's `credential.id`. */
      credentialId: string
      /** The passkey's PRF output in base64url; null when the browser returned none. */
      prfOutput: string | null
    }
    result: null
  }
  /** Names an account in the interface; an empty name shows its email address again. */
  "bitwarden.renameAccount": {
    payload: { accountId: string; name: string }
    result: null
  }
  /** Fetches an unlocked account's items from its server now. */
  "bitwarden.sync": { payload: { accountId: string }; result: null }
  /** Exact-host Apple Passwords matches. Secrets never enter the sign-in page. */
  "bitwarden.passwordsLogins": {
    payload: { server: string; endpoints?: CustomEndpoints }
    result: { loginId: string; email: string; host: string }[]
  }
  "bitwarden.signInFromPasswords": {
    payload: { server: string; endpoints?: CustomEndpoints; loginId: string }
    result: SignInOutcome
  }
  "bitwarden.signIn": {
    payload: {
      server: string
      /** API and identity addresses of a self-hosted server, when they do not follow from `server`. */
      endpoints?: CustomEndpoints
      email: string
      password: string
    }
    result: SignInOutcome
  }
  /**
   * Signs in with a passkey instead of the master password, asked for in a window of the server's
   * web vault; fails as cancelled when the user closes the passkey dialog or the window.
   */
  "bitwarden.signInWithPasskey": {
    payload: { server: string; endpoints?: CustomEndpoints }
    result: { accountId: string }
  }
  "bitwarden.pendingSignIn": { payload: null; result: PendingSignInView | null }
  "bitwarden.sendEmailCode": { payload: null; result: null }
  "bitwarden.submitSecondStep": {
    payload: { method: CodeSecondStepMethod; code: string }
    result: { accountId: string }
  }
  /**
   * Completes the second step of the waiting sign-in with a passkey or security key, asked for in a
   * window of the server's web vault; fails as cancelled when the user closes the dialog or the window.
   */
  "bitwarden.signInWithSecurityKey": {
    payload: null
    result: { accountId: string }
  }
  "bitwarden.cancelSignIn": { payload: null; result: null }
  "generator.copy": { payload: { password: string }; result: null }
  /**
   * A value the generator view shows. It enters the history at once, or with `settle` once no other
   * value of its kind follows it for a moment, as while an option changes.
   */
  "generator.shown": {
    payload: { value: string; kind: GeneratorKind; settle?: boolean }
    result: null
  }
  /** Keeps a password generated in the add view in the history; the popup may close before it is saved. */
  "generator.record": {
    payload: { password: string; site: string }
    result: null
  }
  "generator.host": { payload: null; result: string | null }
  "history.list": { payload: null; result: HistoryEntry[] }
  "history.copy": { payload: { id: string }; result: null }
  "history.clear": { payload: null; result: null }
  "menu.state": {
    payload: { token: string; part?: "initial" | "accounts" | "suggestion" }
    result: {
      host: string
      kind: FieldKind
      vaults: VaultView[]
      /** A generated password offered for a field that takes a new one. */
      suggestion?: string
      sitePassword?: boolean
      signup?: SignupOffer
      rememberRule?: { length: number; symbols: boolean }
      /** An unfilled local preview may be read as soon as the frame is visible. */
      unfilledPreview?: boolean
      regenerateOnly?: boolean
      pendingAccounts?: boolean
      /** Whether the page waits for a passkey sign-in, which the menu offers. */
      passkey?: boolean
      /** Matching Bitwarden passkeys for the held conditional passkey request. */
      passkeys?: PasskeyOption[]
      /** Set when the form lives in a cross-site iframe, naming the frame's host for clarity. */
      embeddedInHost?: string
    }
  }
  "menu.viewLogin": {
    payload: { token: string; vaultId: string; loginId: string }
    result: null
  }
  "menu.fill": {
    payload: {
      token: string
      vaultId: string
      loginId: string
      /** Confirms filling an HTTPS-saved login onto an unencrypted HTTP page. */
      confirmInsecure?: boolean
    }
    result: null
  }
  "menu.fillSignup": {
    payload: { token: string; offer: SignupOffer }
    result: null
  }
  "menu.rememberRule": {
    payload: { token: string; suggestion: string }
    result: null
  }
  /** Fills the offered password into the new-password fields of the menu's form. */
  "menu.fillSuggestion": { payload: { token: string }; result: null }
  /** Generates a fresh strong password for the open new-password menu, replacing the cached one. */
  "menu.regenerateSuggestion": {
    payload: { token: string }
    result: {
      suggestion: string
      sitePassword: boolean
      unfilledPreview: boolean
      regenerateOnly: boolean
    }
  }
  /** Has the page sign in with a passkey, through the browser's passkey dialog. */
  "menu.usePasskey": { payload: { token: string }; result: null }
  /** Signs the page's held conditional passkey request using a Bitwarden passkey. */
  "menu.signPasskey": {
    payload: {
      token: string
      vaultId: string
      loginId: string
      credentialId: string
    }
    result: null
  }
  "menu.resize": { payload: { token: string; height: number }; result: null }
  "menu.close": {
    payload: { token: string; focusField?: boolean }
    result: null
  }
  /** Moves the focus back from the in-page menu to the field it opened on. */
  "menu.focusField": { payload: { token: string }; result: null }
  "menu.connect": { payload: { token: string; vaultId: string }; result: null }
  /** Opens the popup's form for a new login on the page. */
  "menu.newLogin": { payload: { token: string }; result: null }
  "prompt.state": { payload: { token: string }; result: PromptState }
  "prompt.confirm": {
    payload: {
      token: string
      targetId: string | null
      /** For multi-vault updates: which matched vaults to update; defaults to all matched vaults. */
      targetIds?: string[]
      /** Edited username/password from the save prompt, overriding the captured values. */
      username?: string
      password?: string
      /** For a vault that keeps them: the new login's name, empty for its site, and folder. */
      name?: string
      folderId?: string | null
    }
    result: null
  }
  /** Unlocks a locked vault (inline for Bitwarden, or via popup) and saves the pending login once ready. */
  "prompt.unlockAndSave": {
    payload: {
      token: string
      vaultId: string
      masterPassword?: string
      /** An unlock passkey's answer for a Bitwarden vault, in place of its master password. */
      passkey?: { credentialId: string; prfOutput: string | null }
      username?: string
      password?: string
      name?: string
    }
    result: { completed: boolean }
  }
  /** What the prompt needs to unlock one of its locked vaults with a passkey; null when it has none. */
  "prompt.passkeyUnlock": {
    payload: { token: string; vaultId: string }
    result: PasskeyUnlockRequest | null
  }
  /** The folders of one of the prompt's vaults. */
  "prompt.folders": {
    payload: { token: string; vaultId: string }
    result: Folder[]
  }
  "prompt.never": { payload: { token: string }; result: null }
  "prompt.close": { payload: { token: string }; result: null }
  "prompt.resize": { payload: { token: string; height: number }; result: null }
  "content.init": { payload: null; result: ContentConfig }
  /** What is under the pointer: a link's URI or a picture as a PNG; empty when it is neither. */
  "content.codeCandidate": {
    payload: { uri?: string; image?: string }
    result: boolean
  }
  "content.openMenu": {
    /**
     * `newPassword` for a field that takes a new password, which gets a generated one offered
     * within `fieldRules`; `passkey` when the page waits for a passkey sign-in.
     */
    payload: {
      kind: FieldKind
      newPassword?: boolean
      fieldRules?: FieldRules
      passkey?: boolean
      passkeyRequest?: PasskeyGetRequest | null
    }
    result: { token: string }
  }
  "content.passkeyGet": {
    payload: { requestId: string; request: PasskeyGetRequest }
    result: PasskeyBridgeOutcome
  }
  "content.passkeyCreate": {
    payload: { requestId: string; request: PasskeyCreateRequest }
    result: PasskeyBridgeOutcome
  }
  "content.passkeyCancel": {
    payload: { requestId: string }
    result: null
  }
  /** Whether a ready vault has one-time codes for the frame, asked once the frame has a code field. */
  "content.hasCodes": { payload: null; result: boolean }
  "content.closeMenu": { payload: null; result: null }
  "content.submitted": {
    /**
     * `newPassword` when the password was typed into a field for a new one; `currentPassword`
     * when a change-password form also carries the old password; `usernameOnPage` the account
     * the page names without a field for it, for when `username` is empty.
     */
    payload: {
      username: string
      password: string
      newPassword?: boolean
      currentPassword?: string
      usernameOnPage?: string
    }
    result: null
  }
  "content.ready": { payload: null; result: null }
}

/**
 * Sends a request to the background and resolves with its result, or rejects with a RequestError
 * carrying the ErrorCode. A background older than the view rejects a request it does not know with
 * `unsupported`, or `noResponse` if older still; `isUnsupportedRequest` tells both apart from a
 * failure, so a view can leave the feature out.
 */
export function callBackground<K extends keyof BackgroundApi & string>(
  type: K,
  payload: BackgroundApi[K]["payload"],
): Promise<BackgroundApi[K]["result"]> {
  return sendRequest<BackgroundApi, K>(type, payload)
}

/** Messages the background sends to content scripts in a given frame. */
export type ContentMessage =
  /** Fetch this frame's new configuration without sharing the changed storage values. */
  | { type: "config.changed" }
  | {
      type: "fill"
      origin: string
      username: string
      password: string
      /** Custom fields for the page fields of the same name. */
      fields: FillField[]
      autoSubmit: boolean
    }
  /**
   * Whether a `fill` sent now would have a password field to fill, answered with a boolean. The
   * form of the first step of a two-step sign-in has none, and no password is read for it.
   */
  | { type: "fillsPassword" }
  | { type: "fillCode"; origin: string; code: string }
  /** A generated password for the new-password fields of the menu's form. */
  | { type: "fillNew"; origin: string; password: string; signup?: SignupValues }
  /** What the fields `fillNew` would fill set for a password, answered with `FieldRules` or null. */
  | { type: "newPasswordRules"; signupToken?: string }
  /** Identifier (`id`, `name`, label, etc.) of the right-clicked or focused editable control. */
  | { type: "elementIdentifier" }
  | {
      type: "setFieldRole"
      role: FieldChoice
      origin: string
    }
  | { type: "fieldRoleSaved"; origin: string; role: FieldChoice }
  | { type: "inspectField"; origin: string }
  | {
      type: "fillField"
      origin: string
      token: string
      kind: "username" | "password" | "code"
      value: string
    }
  | { type: "cycleHint"; origin: string; index: number; total: number }
  | { type: "usePasskey" }
  | { type: "resolvePasskey"; credential: SerializedGetResult }
  | { type: "menu.resize"; height: number }
  | { type: "menu.close"; focusField?: boolean }
  | { type: "menu.focusField" }
  | { type: "prompt.show"; token: string }
  | { type: "prompt.resize"; height: number }
  | { type: "prompt.close" }
  | { type: "prompt.focus" }
  | { type: "fieldInfo" }

export interface FieldInfo {
  /** Absent on tabs that still run an older content script. */
  fillsPassword?: boolean
  hasField: boolean
  focused: boolean
}

export const CONTENT_MESSAGE = "keywardContent"

/**
 * A storage.local key whose value changes when vaults become ready or locked or their items
 * change. Extension views observe this timestamp, while page scripts get a config.changed notice.
 */
export const VAULTS_CHANGED_KEY = "sources.changedAt"

/**
 * A view that asks for the Passwords pairing code holds a port of this name open. When the last
 * one closes while the code is awaited, the pairing ends and the Mac closes its code window.
 */
export const APPLE_PAIRING_PORT = "apple-pairing"

/**
 * The popup that lists the logins of a site asking through the browser's sign-in dialog holds a
 * port of this name open; when it closes without a choice, the browser's dialog asks instead.
 */
export const HTTP_AUTH_PORT = "http-auth"

/**
 * The popup showing a modal WebAuthn passkey chooser/save prompt holds a port of this name open;
 * when it closes without a choice, the request is cancelled cleanly.
 */
export const PASSKEY_PORT = "passkey-prompt"

export function isContentMessage(
  message: unknown,
): message is { [CONTENT_MESSAGE]: 1 } & ContentMessage {
  return (
    typeof message === "object" &&
    message !== null &&
    CONTENT_MESSAGE in message &&
    message[CONTENT_MESSAGE] === 1
  )
}
