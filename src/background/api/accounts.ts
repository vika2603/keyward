import type { HelperCheck } from "@/lib/providers/apple/helper-port"
import type { AppleState } from "@/lib/providers/apple/helper-session"
import type { CodeEntry } from "@/lib/providers/apple/listing"
import type { CodeSecondStepMethod } from "@/lib/providers/bitwarden/auth"
import type {
  AccountSummary,
  PendingSignInView,
  SignInOutcome,
} from "@/lib/providers/bitwarden/bitwarden-provider"
import type { CustomEndpoints } from "@/lib/providers/bitwarden/server"
import type { PasskeyUnlockRequest } from "@/lib/providers/types"
import type {
  MasterPasswordLogin,
  PairableVault,
  PasswordsAvailability,
} from "../master-password"

export type AccountApi = {
  /** Opens the toolbar popup from the welcome page, once a vault is connected. */
  "welcome.openPopup": { payload: null; result: null }
  /** Metadata only, for the popup rows that have already appeared on the active page. */
  "apple.codeAccounts": { payload: { url: string }; result: CodeEntry[] }
  "apple.state": { payload: null; result: AppleState }
  "apple.startPairing": { payload: { restart: boolean }; result: AppleState }
  /**
   * Whether the browser reaches the helper: starts it on a port of its own for its hello, so
   * nothing shows on the Mac, and leaves the session and the Passwords switch alone.
   */
  "apple.checkSetup": { payload: null; result: HelperCheck }
  "apple.submitCode": { payload: { code: string }; result: AppleState }
  /**
   * Opens the popup on the pairing with Passwords for a page that was asked to use it; the popup
   * closes once paired.
   */
  "apple.pairInPopup": { payload: null; result: null }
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
  /** The vaults that may keep the account's master password but list no logins until paired. */
  "bitwarden.pairableMasterPasswordVaults": {
    payload: { accountId: string }
    result: PairableVault[]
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
    result: { loginId: string; email: string; host: string; title?: string }[]
  }
  /** Whether Passwords lists the accounts of a server, must be paired first, or is not to be used. */
  "bitwarden.passwordsAvailability": {
    payload: { server: string; endpoints?: CustomEndpoints }
    result: PasswordsAvailability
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
}
