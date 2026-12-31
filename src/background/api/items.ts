import type { ApiCall } from "@/lib/messaging"
import type {
  EditableLogin,
  EditableNote,
  Folder,
  LoginDetails,
  LoginEdit,
  LoginUpdate,
  NewLoginDetails,
  NoteDetails,
  OneTimeCode,
  PastPassword,
  VaultGroups,
  VaultInfo,
} from "@/lib/providers/types"
import type { BatchTransferInput, BatchTransferResult } from "../batch-transfer"
import type { SaveTarget } from "../save-targets"
import type {
  NoteTransferTargetsResult,
  TransferLoginResult,
  TransferNoteResult,
  TransferTargetsResult,
} from "../transfer"

type LoginRef = { vaultId: string; loginId: string }
type NoteRef = { vaultId: string; noteId: string }
type ItemRef = { vaultId: string; itemId: string }

type TransferOptions = {
  sourceVaultId: string
  targetVaultId: string
  move: boolean
  folderId?: string | null
  /** Reuse the attempt on retries so a failed response never leads to a second copy. */
  attempt?: string
}

export type ItemApi = {
  /**
   * The popup's reads below take any login of the vault, as a search finds them; what they return
   * stays in the popup or goes to the clipboard, never into a page.
   */
  "popup.compareSite": ApiCall<
    {
      host: string
      username: string
      entries: LoginRef[]
    },
    "same" | "different" | "missing"
  >
  "popup.changePassword": ApiCall<LoginRef & { host: string }>
  "popup.clearClipboard": ApiCall
  "popup.copyPassword": ApiCall<LoginRef>
  /** Copies text the popup shows; a secret is cleared from the clipboard after a while. */
  "popup.copyText": ApiCall<{ text: string; secret?: boolean }>
  "popup.details": ApiCall<LoginRef, LoginDetails>
  /**
   * The active page's host and the login's own, when the login is not offered on the page; null
   * when it is, or when there is no web page or the login names no site.
   */
  "popup.pageLink": ApiCall<
    LoginRef,
    { pageHost: string; loginHost: string } | null
  >
  /** Adds a site rule that makes the login's site and the active page's host share logins. */
  "popup.linkToPage": ApiCall<LoginRef & { pageHost?: string }>
  "popup.revealPassword": ApiCall<LoginRef, { password: string }>
  "popup.oneTimeCode": ApiCall<LoginRef, OneTimeCode>
  "popup.note": ApiCall<NoteRef, NoteDetails>
  /** A note's fields for the edit view, when its details say it is editable. */
  "popup.editableNote": ApiCall<NoteRef, EditableNote>
  /** Vaults a new secure note can be saved to. */
  "popup.noteTargets": ApiCall<null, VaultInfo[]>
  "popup.saveNote": ApiCall<{
    vaultId: string
    note: EditableNote
    /**
     * Names this note's attempt to be saved, the same for each Save of the form, so a Save
     * pressed again after a failure does not store it twice; left out by an older view.
     */
    attempt?: string
  }>
  "popup.editNote": ApiCall<NoteRef & { note: EditableNote }>
  /** Moves a note to the provider's trash. */
  "popup.removeNote": ApiCall<NoteRef>
  /** A login's earlier passwords, when its details count them. */
  "popup.passwordHistory": ApiCall<LoginRef, PastPassword[]>
  /** A login's fields for the edit view, when its details say it is editable. */
  "popup.editable": ApiCall<LoginRef, EditableLogin>
  "popup.editLogin": ApiCall<LoginRef & { change: LoginEdit }>
  /**
   * Replaces a login's password, and its username when one is given, including providers without
   * full editing such as Apple Passwords. Gives the login's ID afterwards, which changes with the
   * username for Apple Passwords; an older background answers null.
   */
  "popup.updatePassword": ApiCall<
    LoginRef & { password: string; username?: string },
    LoginUpdate | null
  >
  /**
   * Hands an authenticator key, an `otpauth://` URI or a setup key, to a login's vault. Apple
   * Passwords opens on the Mac and asks which login of the site gets it.
   */
  "popup.setUpLoginCode": ApiCall<LoginRef & { key: string }>
  /** Other ready vaults that can receive a copy or move of a login. */
  "popup.transferTargets": ApiCall<LoginRef, TransferTargetsResult>
  /** Copies or moves a login from one ready vault to another. */
  "popup.transferLogin": ApiCall<
    TransferOptions & {
      loginId: string
      conflict: "create" | "update"
      importTotp?: boolean
    },
    TransferLoginResult
  >
  /** Other ready vaults that can receive a copy or move of a secure note. */
  "popup.transferNoteTargets": ApiCall<NoteRef, NoteTransferTargetsResult>
  /** Copies or moves a secure note from one ready vault to another. */
  "popup.transferNote": ApiCall<
    TransferOptions & { noteId: string },
    TransferNoteResult
  >
  /** Opens, for a short while, an item that asks for the master password again. */
  "popup.passReprompt": ApiCall<ItemRef & { password: string }>
  /** Takes a login or note out of the trash. */
  "popup.restoreItem": ApiCall<ItemRef>
  /** Deletes a login or note in the trash for good. */
  "popup.purgeItem": ApiCall<ItemRef>
  "popup.addToCollection": ApiCall<ItemRef & { collectionId: string }>
  "popup.removeFromCollection": ApiCall<ItemRef & { collectionId: string }>
  "popup.moveToFolder": ApiCall<
    ItemRef & { fromFolderId: string | null; folderId: string | null }
  >
  /** Stars a login or a note, or takes its star away. */
  "popup.setFavorite": ApiCall<ItemRef & { favorite: boolean }>
  /** Moves a login to the provider's trash. */
  "popup.removeLogin": ApiCall<LoginRef>
  /** Removes one saved passkey from a login item. */
  "popup.removePasskey": ApiCall<LoginRef & { credentialId: string }>
  /** Copies the password of one login over that of another login, in another vault or the same one. */
  "popup.syncConflict": ApiCall<{
    sourceVaultId: string
    sourceLoginId: string
    targetVaultId: string
    targetLoginId: string
  }>
  /** Folders of an unlocked vault, accessible from options and popup pages. */
  "options.vaultFolders": ApiCall<{ vaultId: string }, Folder[]>
  /** Batch copies or moves a folder (or whole vault) between unlocked Bitwarden accounts. */
  "options.batchTransfer": ApiCall<BatchTransferInput, BatchTransferResult>
  /** Where a login for the typed site can be saved; `unsupported` cannot store that site. */
  "popup.saveTargets": ApiCall<
    { site: string },
    {
      targets: SaveTarget[]
      defaultTarget: string | null
      unsupported: VaultInfo[]
    }
  >
  /**
   * On-demand HIBP k-anonymity breach check for a saved login's password. `password` is that
   * password when the popup has read it already, so the vault is not asked for it again.
   */
  "popup.checkBreach": ApiCall<
    LoginRef & { password?: string },
    { count: number }
  >
  "popup.saveLogin": ApiCall<{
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
  }>
  /** The folders a new item can be filed in, for a vault that has folders. */
  "popup.folders": ApiCall<{ vaultId: string }, Folder[]>
  /** Organizations, folders, and collections of a vault. */
  "popup.groups": ApiCall<{ vaultId: string }, VaultGroups>
  "popup.createFolder": ApiCall<{ vaultId: string; name: string }, Folder>
  "popup.renameFolder": ApiCall<{
    vaultId: string
    folderId: string
    name: string
  }>
  "popup.deleteFolder": ApiCall<{ vaultId: string; folderId: string }>
  "popup.cloneItem": ApiCall<ItemRef>
  "popup.archiveItem": ApiCall<ItemRef>
  "popup.unarchiveItem": ApiCall<ItemRef>
}
