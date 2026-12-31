import type { ErrorCode } from "@/lib/error-codes"
import type { LoginMethod, MethodHint } from "@/lib/login-method"
import type { ApiCall } from "@/lib/messaging"
import type { PasskeyPromptView } from "@/lib/passkeys/types"
import type { SecurityAuditReport } from "@/lib/providers/audit"
import type {
  ArchivedItem,
  LoginSummary,
  NoteSummary,
  ProviderKind,
  TrashedItem,
  VaultGroups,
  VaultInfo,
} from "@/lib/providers/types"
import type { ToolbarMode } from "@/lib/side-panel"
import type { RecentFill } from "../recent-fills"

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
  | { name: "main"; fresh?: boolean; focusSearch?: boolean }
  | { name: "generator" }
  /** `back` names the view to return to once connected; the main view otherwise. */
  | {
      name: "connect"
      kind: ProviderKind
      vaultId?: string
      /**
       * Close the connection popup to return to what asked for it: the field's still-open menu, or
       * a page that goes on once the vault is open.
       */
      fromMenu?: boolean
      back?: "codeSetup" | "httpAuth" | "passkey"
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
type PopupLoginView = (
  | { name: "detail" }
  | { name: "edit" | "editCredentials" }
) & {
  vault: VaultInfo
  login: LoginSummary
}

interface PageInfo {
  paused?: boolean
  url: string
  host: string
}

export type PopupApi = {
  "options.toolbarMode": ApiCall<{ mode: ToolbarMode }>
  "popup.loginHint": ApiCall<
    { origin: string; choice?: LoginMethod | "off" | "clear" },
    MethodHint | null
  >
  "popup.state": {
    /**
     * A lock check asks only for vault status, without reading items or resetting idle timers. A
     * form that only names the page asks for no vaults; an older background sends them all the same.
     */
    payload:
      | null
      | { statusOnly: true }
      | { pageOnly: true }
      | { deferCodes: true }
    result: { page: PageInfo | null; vaults: VaultView[] }
  }
  "popup.resume": ApiCall<{ host: string }>
  "popup.clearSearch": ApiCall<{ searchId: string }>
  "popup.pin": ApiCall<{
    host: string
    vaultId: string
    loginId: string
    pinned: boolean
  }>
  "options.clearLoginChoices": ApiCall
  "options.rankLogins": ApiCall<{ enabled: boolean }>
  "options.rememberRecent": ApiCall<{ enabled: boolean }>
  "popup.recent": ApiCall<
    { action: "list" | "clear" },
    { enabled: boolean; entries: (RecentFill & { vault: VaultInfo })[] }
  >
  "popup.takeView": ApiCall<null, PopupView | PopupLoginView>
  /** The site waiting for a login through the browser's sign-in dialog; null once it stopped. */
  "popup.httpAuth": ApiCall<null, HttpAuthView | null>
  /** Signs in to the waiting site with a login of its own. */
  "popup.answerHttpAuth": ApiCall<{
    requestId: string
    vaultId: string
    loginId: string
  }>
  /** Signs in to the waiting site with a login the user typed. */
  "popup.answerTypedHttpAuth": ApiCall<{
    requestId: string
    username: string
    password: string
  }>
  /** Leaves the waiting site to the browser's own sign-in dialog. */
  "popup.declineHttpAuth": ApiCall
  /** Active WebAuthn passkey prompt waiting on the user's choice, or null once settled. */
  "popup.passkey": ApiCall<null, PasskeyPromptView | null>
  /** Signs the pending WebAuthn get request with the chosen Bitwarden passkey. */
  "popup.answerPasskeyGet": ApiCall<{
    vaultId: string
    loginId: string
    credentialId: string
  }>
  /** Creates and saves a passkey for the pending WebAuthn create request in Bitwarden. */
  "popup.answerPasskeyCreate": ApiCall<{
    vaultId: string
    loginId?: string | null
  }>
  /** Hands the pending WebAuthn request off to native browser / Apple Passwords. */
  "popup.fallbackPasskey": ApiCall
  /** Every login and note of each vault that can list itself whole, for browsing in the popup. */
  "popup.allItems": ApiCall<null, VaultView[]>
  /** Logins of the whole vault matching the query, per vault. */
  "popup.search": ApiCall<{ query: string; scope?: string }, VaultView[]>
  /** The authenticator key picked from a page: what it is for and where it can go. */
  "popup.codeSetup": ApiCall<
    null,
    {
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
  >
  /** Stores the picked key: in a Bitwarden login, or through the Passwords app. */
  "popup.setUpCode": ApiCall<{ vaultId: string; loginId?: string }>
  /** Locks one Bitwarden account, or ends the Apple pairing. */
  "popup.lock": ApiCall<{ vaultId: string }>
  /** Locks every account and ends the Apple pairing, as the lock-all shortcut does. */
  "popup.lockAll": ApiCall
  /** Forces a fresh sync of all unlocked Bitwarden vaults. */
  "popup.syncAll": ApiCall
  /** Runs a local password hygiene audit across unlocked Bitwarden vaults. */
  "popup.securityAudit": ApiCall<null, SecurityAuditReport>
}
