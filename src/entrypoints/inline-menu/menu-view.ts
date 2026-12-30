import type { BackgroundApi, FieldKind, VaultView } from "@/background/api"
import { confirmsWithSystem } from "@/components/keyward/vault-traits"
import { joinSentences, t } from "@/lib/i18n"
import { vaultsToOffer, waitsForUser } from "@/lib/offered-vaults"
import {
  vaultOfLogin,
  vaultsMatchingFilter,
  vaultsWithUsernames,
} from "./menu-filter"

/** Show a quick filter box once the menu lists at least this many logins. */
const FILTER_THRESHOLD = 5

export type MenuState = BackgroundApi["menu.state"]["result"]

/** What the menu's view is derived from. */
export interface MenuInput {
  /** What the background sent; null while it loads. */
  state: MenuState | null
  /** The user explicitly opened the menu from the icon or keyboard. */
  requested: boolean
  /** The menu's own filter, as typed. */
  filter: string
  expandedLogins: boolean
  /** What the page's field holds, trimmed. */
  fieldQuery: string
  /** The row whose fill runs, by login ID or a row marker; null while none runs. */
  busyId: string | null
  /** Whether the menu asks before filling a page without HTTPS. */
  confirmingInsecure: boolean
  /** Whether a notice shows under the rows. */
  hasNotice: boolean
}

/** What the menu shows, derived from its state. */
interface MenuView {
  /** Whether to report a slow initial lookup. */
  loading: boolean
  /** Whether a row can request a credential or generated password. */
  hasGuardedActions: boolean
  /** Whether any vault is open, so that a new login can be saved to it. */
  anyReady: boolean
  /** Whether the menu's own filter box shows. */
  showFilter: boolean
  canExpandLogins: boolean
  /** The vaults the menu lists, with only the logins that match. */
  shownVaults: VaultView[]
  /** Whether the menu hides altogether, as when no username matches what the field holds. */
  hidden: boolean
  /** The generated password offered, if any. */
  suggestion: string | undefined
  /** Whether each vault's logins show under its name. */
  headed: boolean
  /** Whether the menu says the site has no logins or codes. */
  isEmpty: boolean
  /** Whether the menu says no login matches its filter. */
  noFilterMatches: boolean
  /** Whether the menu offers the passkey sign-in the page waits for. */
  offersPasskey: boolean
  /** Whether the menu says Touch ID is asked for. */
  waitsForTouchId: boolean
  /** Whether a chosen code is being read without the system asking; one about to expire waits for the next. */
  waitsForCode: boolean
  /**
   * Whether the vaults' rows ignore clicks, as while a fill runs. While a code waits for Touch ID
   * they stay active, so that a row picked again asks again after a dismissed prompt.
   */
  vaultRowsDisabled: boolean
  /** What a screen reader reads as the menu shows; empty for nothing. */
  status: string
}

/** The vaults the menu lists: those matching what the field holds, else its own filter. */
function shownVaultsOf(
  offeredVaults: VaultView[],
  fieldQuery: string,
  activeFilter: string,
): VaultView[] {
  if (fieldQuery) return vaultsWithUsernames(offeredVaults, fieldQuery)
  if (activeFilter) return vaultsMatchingFilter(offeredVaults, activeFilter)
  return offeredVaults
}

/** How many logins the ready vaults among `vaults` hold. */
function readyLoginCount(vaults: readonly VaultView[]): number {
  return vaults
    .filter((vault) => vault.status === "ready")
    .reduce((sum, vault) => sum + vault.logins.length, 0)
}

/**
 * The vault a chosen code is read from; undefined while none is. Only a code keeps the menu open
 * for Touch ID: a Passwords login closes it with its user name before Touch ID is asked for.
 */
function codeVaultOf(
  state: MenuState | null,
  shownVaults: readonly VaultView[],
  busyId: string | null,
): VaultView | undefined {
  if (state?.kind !== "code" || busyId === null) return undefined
  return vaultOfLogin(shownVaults, busyId)
}

/**
 * What the in-page menu shows for its state. While the user types into the field, the menu lists
 * only the logins whose username matches and hides altogether when none does.
 */
export function menuView({
  state,
  requested,
  filter,
  fieldQuery,
  expandedLogins,
  busyId,
  confirmingInsecure,
  hasNotice,
}: MenuInput): MenuView {
  const allVaults = state?.vaults ?? []
  const offeredVaults = vaultsToOffer(allVaults)
  const typed = fieldQuery !== ""
  const suggestion = typed ? undefined : state?.suggestion
  const canExpandLogins =
    !!suggestion &&
    offeredVaults.some(
      (vault) =>
        vault.status === "ready" && !vault.error && vault.logins.length > 0,
    )
  // Unlock and error actions stay available even with saved logins folded.
  const visibleVaults =
    canExpandLogins && !expandedLogins
      ? offeredVaults.filter((vault) => vault.status !== "ready" || vault.error)
      : offeredVaults
  const showFilter =
    !typed && readyLoginCount(visibleVaults) >= FILTER_THRESHOLD
  const activeFilter = showFilter ? filter.trim() : ""
  const shownVaults = shownVaultsOf(visibleVaults, fieldQuery, activeFilter)
  const nothingShown = shownVaults.length === 0
  const isEmpty =
    !typed &&
    !activeFilter &&
    nothingShown &&
    !hasNotice &&
    !suggestion &&
    !state?.emailAction &&
    !state?.restore &&
    !state?.passkey
  const hidden =
    !confirmingInsecure &&
    (typed ? state === null || nothingShown : !requested && isEmpty)
  const listing = state !== null && !confirmingInsecure && !hidden
  // A vault that failed to load lists no rows, whatever logins it still holds.
  const listedLogins = readyLoginCount(
    shownVaults.filter((vault) => !vault.error),
  )
  const noFilterMatches = Boolean(activeFilter) && nothingShown
  const codeVault = codeVaultOf(state, shownVaults, busyId)
  const waitsForTouchId =
    codeVault !== undefined && confirmsWithSystem(codeVault)
  const offersPasskey = Boolean(state?.passkey) && !typed
  return {
    hasGuardedActions:
      listedLogins > 0 ||
      Boolean(suggestion || state?.emailAction) ||
      offersPasskey ||
      confirmingInsecure,
    loading: state === null && !typed && requested,
    anyReady: allVaults.some((vault) => vault.status === "ready"),
    showFilter,
    canExpandLogins,
    shownVaults,
    hidden,
    suggestion,
    // A lone list of logins needs no heading saying where they come from.
    headed: shownVaults.length > 1 || Boolean(suggestion),
    isEmpty,
    noFilterMatches,
    offersPasskey,
    waitsForTouchId,
    waitsForCode: codeVault !== undefined && !waitsForTouchId,
    vaultRowsDisabled: busyId !== null && !waitsForTouchId,
    status: listing
      ? statusOf({
          kind: state.kind,
          host: state.host,
          listedLogins,
          isEmpty,
          noFilterMatches,
          suggested: !!suggestion,
          field: state.signupField,
          reuse: state.unfilledPreview === false,
          regenerateOnly: !!state.regenerateOnly,
          asksToConnect: shownVaults.some(waitsForUser),
        })
      : "",
  }
}

/**
 * What a screen reader reads as the menu shows: how many logins or codes it lists, that none
 * matches the filter, that a strong password is suggested, after the count when logins show too,
 * that no open vault has any, or that the site has none. Empty while it lists none of these, as
 * when only a vault that failed to load shows.
 */
function statusOf({
  kind,
  host,
  listedLogins,
  isEmpty,
  noFilterMatches,
  suggested,
  field,
  reuse,
  regenerateOnly,
  asksToConnect,
}: {
  kind: FieldKind
  host: string
  listedLogins: number
  isEmpty: boolean
  noFilterMatches: boolean
  suggested: boolean
  field?: "email" | "username"
  reuse: boolean
  regenerateOnly: boolean
  /** Whether a vault to pair, unlock or set up shows. */
  asksToConnect: boolean
}): string {
  const forCodes = kind === "code"
  let suggestion = ""
  if (suggested) {
    if (field === "email") suggestion = t("overlay.menu.emailAlias")
    else if (field === "username") suggestion = t("overlay.menu.randomName")
    else if (regenerateOnly) suggestion = t("overlay.menu.newPassword")
    else suggestion = t(reuse ? "overlay.menu.reuse" : "overlay.menu.suggested")
  }
  if (listedLogins === 1)
    return joinSentences([
      t(forCodes ? "overlay.menu.oneCode" : "overlay.menu.oneLogin", { host }),
      suggestion,
    ])
  if (listedLogins > 1)
    return joinSentences([
      t(forCodes ? "overlay.menu.codeCount" : "overlay.menu.loginCount", {
        count: listedLogins,
        host,
      }),
      suggestion,
    ])
  if (noFilterMatches) return t("overlay.menu.noFilterMatches")
  if (suggested) return suggestion
  if (asksToConnect)
    return t(
      forCodes
        ? "overlay.menu.noUnlockedCodes"
        : "overlay.menu.noUnlockedLogins",
      { host },
    )
  if (!isEmpty) return ""
  return t(forCodes ? "overlay.menu.noCodes" : "overlay.menu.noLogins", {
    host,
  })
}
