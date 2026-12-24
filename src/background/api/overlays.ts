import type { AliasMethod, ForwardingService } from "@/lib/email-forwarding"
import type { ErrorCode } from "@/lib/error-codes"
import type { PasskeyOption } from "@/lib/passkeys/types"
import type {
  Folder,
  PasskeyUnlockRequest,
  VaultInfo,
} from "@/lib/providers/types"
import type { LoginRef } from "../recent-usernames"
import type { FieldKind } from "./content"
import type { VaultView } from "./popup"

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

export type OverlayApi = {
  "menu.state": {
    payload: {
      token: string
      part?: "initial" | "accounts" | "suggestion"
      alias?: AliasMethod
    }
    result: {
      host: string
      kind: FieldKind
      vaults: VaultView[]
      /** The login the keyboard enters the menu on, when one is likelier than the rest. */
      likeliest?: LoginRef
      /** The preview shown for a new password or a registration username. */
      signupField?: "email" | "username"
      emailAction?: "setup" | ForwardingService
      aliasMethods?: AliasMethod[]
      restore?: { label: string; started: number }

      alias?: AliasMethod
      suggestion?: string
      sitePassword?: boolean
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
  "menu.rememberRule": {
    payload: { token: string; suggestion: string }
    result: null
  }
  /** Fills the generated username or password shown in this menu. */
  "menu.fillSuggestion": {
    payload: { token: string; preview?: string; service?: ForwardingService }
    result: null
  }
  "menu.registration": {
    payload: { token: string; action: "restore" | "discard"; started: number }
    result: null
  }
  "menu.emailSettings": { payload: { token: string }; result: null }
  /** Generates another suggestion of the same kind. */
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
}
