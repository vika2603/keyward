import type { ApiCall } from "@/lib/messaging"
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
  "welcome.openPopup": ApiCall
  /** Metadata only, for the popup rows that have already appeared on the active page. */
  "apple.codeAccounts": ApiCall<{ url: string }, CodeEntry[]>
  "apple.state": ApiCall<null, AppleState>
  "apple.startPairing": ApiCall<{ restart: boolean }, AppleState>
  /**
   * Whether the browser reaches the helper: starts it on a port of its own for its hello, so
   * nothing shows on the Mac, and leaves the session and the Passwords switch alone.
   */
  "apple.checkSetup": ApiCall<null, HelperCheck>
  "apple.submitCode": ApiCall<{ code: string }, AppleState>
  /**
   * Opens the popup on the pairing with Passwords for a page that was asked to use it; the popup
   * closes once paired.
   */
  "apple.pairInPopup": ApiCall
  /** Opens the Passwords app, searching for a site when one is given. */
  "apple.openPasswordsApp": ApiCall<{ site?: string }>
  /** Opens the Passwords app's form for a new password with the site filled in. */
  "apple.openNewPasswordSheet": ApiCall<{ site: string }>
  "bitwarden.accounts": ApiCall<null, AccountSummary[]>
  "bitwarden.unlock": ApiCall<{ accountId: string; password: string }>
  /**
   * The logins other vaults keep for the account's own sign-in, whose password is its master
   * password; a vault that is not open lists none.
   */
  "bitwarden.masterPasswordLogins": ApiCall<
    { accountId: string },
    MasterPasswordLogin[]
  >
  /** The vaults that may keep the account's master password but list no logins until paired. */
  "bitwarden.pairableMasterPasswordVaults": ApiCall<
    { accountId: string },
    PairableVault[]
  >
  /** Unlocks an account with the master password a vault keeps; the vault may ask the user first. */
  "bitwarden.unlockFromVault": ApiCall<{
    accountId: string
    vaultId: string
    loginId: string
  }>
  "bitwarden.signOut": ApiCall<{ accountId: string }>
  /** What a page needs to ask for a passkey that unlocks the account; null when it has none. */
  "bitwarden.passkeyUnlock": ApiCall<
    { accountId: string },
    PasskeyUnlockRequest | null
  >
  /** Unlocks an account with the PRF output of a passkey set up for vault encryption. */
  "bitwarden.unlockWithPasskey": ApiCall<{
    accountId: string
    /** Base64url, as the browser's `credential.id`. */
    credentialId: string
    /** The passkey's PRF output in base64url; null when the browser returned none. */
    prfOutput: string | null
  }>
  /** Names an account in the interface; an empty name shows its email address again. */
  "bitwarden.renameAccount": ApiCall<{ accountId: string; name: string }>
  /** Fetches an unlocked account's items from its server now. */
  "bitwarden.sync": ApiCall<{ accountId: string }>
  /** Exact-host Apple Passwords matches. Secrets never enter the sign-in page. */
  "bitwarden.passwordsLogins": ApiCall<
    { server: string; endpoints?: CustomEndpoints },
    { loginId: string; email: string; host: string; title?: string }[]
  >
  /** Whether Passwords lists the accounts of a server, must be paired first, or is not to be used. */
  "bitwarden.passwordsAvailability": ApiCall<
    { server: string; endpoints?: CustomEndpoints },
    PasswordsAvailability
  >
  "bitwarden.signInFromPasswords": ApiCall<
    { server: string; endpoints?: CustomEndpoints; loginId: string },
    SignInOutcome
  >
  "bitwarden.signIn": ApiCall<
    {
      server: string
      /** API and identity addresses of a self-hosted server, when they do not follow from `server`. */
      endpoints?: CustomEndpoints
      email: string
      password: string
    },
    SignInOutcome
  >
  /**
   * Signs in with a passkey instead of the master password, asked for in a window of the server's
   * web vault; fails as cancelled when the user closes the passkey dialog or the window.
   */
  "bitwarden.signInWithPasskey": ApiCall<
    { server: string; endpoints?: CustomEndpoints },
    { accountId: string }
  >
  "bitwarden.pendingSignIn": ApiCall<null, PendingSignInView | null>
  "bitwarden.sendEmailCode": ApiCall
  "bitwarden.submitSecondStep": ApiCall<
    { method: CodeSecondStepMethod; code: string },
    { accountId: string }
  >
  /**
   * Completes the second step of the waiting sign-in with a passkey or security key, asked for in a
   * window of the server's web vault; fails as cancelled when the user closes the dialog or the window.
   */
  "bitwarden.signInWithSecurityKey": ApiCall<null, { accountId: string }>
  "bitwarden.cancelSignIn": ApiCall
}
