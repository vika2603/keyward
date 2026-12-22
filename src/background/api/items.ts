import type {
  EditableLogin,
  EditableNote,
  Folder,
  LoginDetails,
  LoginEdit,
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
import type { EncryptedBackupResult } from "../vault-backup-export"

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
  "popup.compareSite": {
    payload: {
      host: string
      username: string
      entries: LoginRef[]
    }
    result: "same" | "different" | "missing"
  }
  "popup.changePassword": {
    payload: { vaultId: string; loginId: string; host: string }
    result: null
  }
  "popup.clearClipboard": { payload: null; result: null }
  "popup.copyPassword": { payload: LoginRef; result: null }
  /** Copies text the popup shows; a secret is cleared from the clipboard after a while. */
  "popup.copyText": {
    payload: { text: string; secret?: boolean }
    result: null
  }
  "popup.details": { payload: LoginRef; result: LoginDetails }
  /**
   * The active page's host and the login's own, when the login is not offered on the page; null
   * when it is, or when there is no web page or the login names no site.
   */
  "popup.pageLink": {
    payload: LoginRef
    result: { pageHost: string; loginHost: string } | null
  }
  /** Adds a site rule that makes the login's site and the active page's host share logins. */
  "popup.linkToPage": { payload: LoginRef; result: null }
  "popup.revealPassword": {
    payload: LoginRef
    result: { password: string }
  }
  "popup.oneTimeCode": { payload: LoginRef; result: OneTimeCode }
  "popup.note": { payload: NoteRef; result: NoteDetails }
  /** A note's fields for the edit view, when its details say it is editable. */
  "popup.editableNote": { payload: NoteRef; result: EditableNote }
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
  "popup.removeNote": { payload: NoteRef; result: null }
  /** A login's earlier passwords, when its details count them. */
  "popup.passwordHistory": { payload: LoginRef; result: PastPassword[] }
  /** A login's fields for the edit view, when its details say it is editable. */
  "popup.editable": { payload: LoginRef; result: EditableLogin }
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
  "popup.transferTargets": { payload: LoginRef; result: TransferTargetsResult }
  /** Copies or moves a login from one ready vault to another. */
  "popup.transferLogin": {
    payload: TransferOptions & {
      loginId: string
      conflict: "create" | "update"
      importTotp?: boolean
    }
    result: TransferLoginResult
  }
  /** Other ready vaults that can receive a copy or move of a secure note. */
  "popup.transferNoteTargets": {
    payload: NoteRef
    result: NoteTransferTargetsResult
  }
  /** Copies or moves a secure note from one ready vault to another. */
  "popup.transferNote": {
    payload: TransferOptions & { noteId: string }
    result: TransferNoteResult
  }
  /** Opens, for a short while, an item that asks for the master password again. */
  "popup.passReprompt": {
    payload: { vaultId: string; itemId: string; password: string }
    result: null
  }
  /** Takes a login or note out of the trash. */
  "popup.restoreItem": { payload: ItemRef; result: null }
  /** Deletes a login or note in the trash for good. */
  "popup.purgeItem": { payload: ItemRef; result: null }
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
  "popup.removeLogin": { payload: LoginRef; result: null }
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
    payload: BatchTransferInput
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
  /**
   * On-demand HIBP k-anonymity breach check for a saved login's password. `password` is that
   * password when the popup has read it already, so the vault is not asked for it again.
   */
  "popup.checkBreach": {
    payload: { vaultId: string; loginId: string; password?: string }
    result: { count: number }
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
  "popup.cloneItem": { payload: ItemRef; result: null }
  "popup.archiveItem": { payload: ItemRef; result: null }
  "popup.unarchiveItem": { payload: ItemRef; result: null }
}
