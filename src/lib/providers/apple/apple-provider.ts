import type { ErrorCode } from "@/lib/error-codes"
import { equivalentDomainsOf } from "@/lib/matching"
import { serialQueue } from "@/lib/serial-queue"
import { getSettings } from "@/lib/settings"
import { isHostName, isPartOfSite } from "@/lib/site"
import {
  type CodeSetup,
  type Credential,
  type ExistingLogin,
  type FrameRef,
  type ListOptions,
  type LoginDetails,
  type LoginSummary,
  type NewLogin,
  type OneTimeCode,
  type SearchResults,
  VaultError,
  type VaultInfo,
  type VaultProvider,
  type VaultStatus,
  type VaultTraits,
} from "../types"
import { HelperApi, type ListingOptions } from "./helper-api"
import { type ApplePhase, HelperSession, needsSetup } from "./helper-session"
import {
  codeEntryFor,
  type Entry,
  isCodeFor,
  loginId,
  parseLoginId,
  passwordHost,
  storedHostOf,
} from "./listing"
import { APPLE_VAULT_ID } from "./vault-id"

/** Waits between listings after a save, about four seconds in all; a new login can take a moment to show up. */
const SAVE_CHECK_DELAYS_MS = [0, 250, 500, 750, 1000, 1500]

/** How the vault shows in each phase of the connection to the helper. */
const STATUS_OF_PHASE: Record<ApplePhase, VaultStatus> = {
  disabled: "locked",
  unavailable: "unavailable",
  connecting: "locked",
  unpaired: "locked",
  awaitingCode: "locked",
  paired: "ready",
}

/**
 * Passwords keeps a user name and password per site, and macOS asks the user to confirm each read
 * with Touch ID and each save in a window of its own.
 */
export const APPLE_TRAITS: VaultTraits = {
  keepsLoginDetails: false,
  keepsPasskeys: false,
  needsUsernameAndSite: true,
  needsPassword: true,
  replacesExisting: true,
  confirmsWithSystem: true,
}

/** The hosts a login is saved for, the one it is listed under first. */
function hostsOf(entry: Entry): string[] {
  return entry.sites.flatMap((site) => passwordHost(site) ?? [])
}

/** Failures a new listing can put right when the Passwords app has changed since the last one. */
const OUTDATED_FINDINGS: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  "notFound",
  "noCode",
  "apple.ambiguousCode",
  "apple.passwordMismatch",
])

/**
 * Looks a login or code up in the listings of the last minute, and in new ones when those lack it
 * or leave it unclear.
 */
async function lookUpListed<Found>(
  lookUp: (options: ListingOptions) => Promise<Found>,
): Promise<Found> {
  try {
    return await lookUp({ recent: true })
  } catch (error) {
    const mayBeOutdated =
      error instanceof VaultError && OUTDATED_FINDINGS.has(error.code)
    if (!mayBeOutdated) throw error
    return lookUp({})
  }
}

/** Apple Passwords, read and written through the system helper's paired session. */
export class AppleProvider implements VaultProvider {
  readonly kind = "apple" as const
  readonly traits = APPLE_TRAITS
  readonly api: HelperApi
  private readonly saveQueue = serialQueue()

  constructor(readonly helper = new HelperSession()) {
    this.api = new HelperApi(helper)
  }

  ownsVault(vaultId: string): boolean {
    return vaultId === APPLE_VAULT_ID
  }

  async vaults(): Promise<VaultInfo[]> {
    if (!this.helper.enabled) return []
    const state = this.helper.getState()
    const { phase, error } = state
    return [
      {
        id: APPLE_VAULT_ID,
        kind: "apple",
        label: "Passwords",
        status: STATUS_OF_PHASE[phase],
        error,
        awaitingUser: phase === "awaitingCode",
        needsSetup: needsSetup(state),
        confirmsWithSystem: this.traits.confirmsWithSystem,
        setsUpCodeInApp: this.setsUpCodeInApp,
      },
    ]
  }

  /**
   * The page's logins, each marked when it has a one-time code. The helper lists codes apart from
   * logins; a code listing that fails leaves the logins unmarked.
   */
  async logins(
    _vaultId: string,
    page: URL,
    { withoutCodes = false }: ListOptions = {},
  ): Promise<LoginSummary[]> {
    const [entries, codes] = await Promise.all([
      this.listForPage(page.hostname),
      withoutCodes ? [] : this.api.listCodes(page, []).catch(() => []),
    ])
    return entries.map((entry) => ({
      id: loginId(entry.username, entry.site),
      username: entry.username,
      title: entry.customTitle || entry.site,
      host: entry.site,
      ...(entry.sites.length > 1 ? { hosts: hostsOf(entry) } : {}),
      canUpdatePassword: this.canUpdateEntry(entry),
      hasCode: codes.some((code) =>
        isCodeFor(code, entry.username, entry.site),
      ),
    }))
  }

  /** Before pairing, whether Passwords keeps logins for the page, by the helper's own matching. */
  async keepsLoginsFor(_vaultId: string, page: URL): Promise<boolean> {
    const { phase } = this.helper.getState()
    if (phase !== "unpaired" && phase !== "awaitingCode") return false
    return this.api.keepsLogins(page.hostname)
  }

  /** The helper looks logins up by site only, so a search must be a site's address. */
  async search(vaultId: string, query: string): Promise<SearchResults> {
    const host = query.trim().toLowerCase()
    if (!host.includes(".") || !isHostName(host)) return { logins: [] }
    return { logins: await this.logins(vaultId, new URL(`https://${host}`)) }
  }

  /**
   * Logins the helper lists for a page's host and for each site equivalent to it. The helper
   * matches sites itself, so an equivalent site takes a listing of its own, in which only logins
   * saved for that site or under it within its own registrable domain count: Apple's list may name
   * a subdomain, such as shop.univision.com, for it alone, while the helper may match its parent
   * domain too, and the helper takes a public suffix such as `ts.net` for all sites under it.
   */
  private async listForPage(
    host: string,
    options?: ListingOptions,
  ): Promise<Entry[]> {
    const { equivalentDomains } = await getSettings()
    const hosts = [host, ...equivalentDomainsOf(host, equivalentDomains)]
    const listings = await Promise.all(
      hosts.map(async (listedHost) => ({
        listedHost,
        logins: (await this.api.listLogins(listedHost, options)).logins,
      })),
    )
    const entries: Entry[] = []
    for (const { listedHost, logins } of listings) {
      for (const entry of logins) {
        const savedForListedSite =
          listedHost === host ||
          entry.sites.some((site) => isPartOfSite(site, listedHost))
        const listedBefore = entries.some(
          (seen) =>
            seen.username === entry.username && seen.site === entry.site,
        )
        if (savedForListedSite && !listedBefore) entries.push(entry)
      }
    }
    return entries
  }

  /** Page fills must still match the ID offered to that page. Popup reads recheck the saved host. */
  private async listedLogin(
    host: string | null,
    username: string,
    site: string,
    options?: ListingOptions,
  ): Promise<Entry | undefined> {
    if (host === null) {
      const { logins } = await this.api.listLogins(site, options)
      const [listed, other] = logins.filter(
        (entry) => entry.username === username && entry.site === site,
      )
      if (listed && !other) return listed
      return this.uniqueLoginForHost(site, username, options)
    }
    return (await this.listForPage(host, options)).find(
      (entry) => entry.username === username && entry.site === site,
    )
  }

  /**
   * Whether the user chose in the Passwords app never to save passwords for the page's site. Its
   * logins are still listed and filled; only the offer to save a new one is left out.
   */
  async refusesSaving(_vaultId: string, page: URL): Promise<boolean> {
    return (await this.api.listLogins(page.hostname)).neverSaved
  }

  /**
   * The user name and site an ID names, once the helper lists that login for the page. Its own
   * listing for the page, and for its equivalent sites, decides which logins belong to it.
   */
  private async loginForPage(
    id: string,
    page: URL | null,
  ): Promise<{ username: string; site: string }> {
    const { username, site } = siteLoginOf(id)
    const host = page?.hostname ?? null
    await lookUpListed(async (options) => {
      if (!(await this.listedLogin(host, username, site, options)))
        throw new VaultError("The login does not match this page", "notFound")
    })
    return { username, site }
  }

  /**
   * Reads one password; macOS asks for Touch ID first. A login with none, such as one that keeps
   * only a user name or a passkey, gives an empty password.
   */
  async credential(
    _vaultId: string,
    id: string,
    page: URL | null,
  ): Promise<Credential> {
    const { username, site } = await this.loginForPage(id, page)
    const password = await this.api.readPassword(site, username)
    return { username, password: password ?? "" }
  }

  /** The user name is part of the listing, which macOS gives without Touch ID. */
  async username(_vaultId: string, id: string, page: URL): Promise<string> {
    return (await this.loginForPage(id, page)).username
  }

  private canUpdateEntry(entry: Entry) {
    return entry.sites.some((savedSite) => {
      try {
        return this.canSave(new URL(`https://${savedSite}`))
      } catch {
        return false
      }
    })
  }

  async details(
    _vaultId: string,
    id: string,
    page: URL | null,
  ): Promise<LoginDetails> {
    const { username, site } = siteLoginOf(id)
    const target = page ?? new URL(`https://${site}`)
    const [entry, codes] = await Promise.all([
      this.listedLogin(page?.hostname ?? null, username, site),
      this.api.listCodes(target, []).catch(() => []),
    ])
    if (!entry)
      throw new VaultError("The login does not match this page", "notFound")
    return {
      username,
      name: entry.customTitle,
      uris: entry.sites,
      hasCode: codes.some((code) => isCodeFor(code, username, site)),
      secretsWithheld: false,
      // The helper has no command to change or delete a login; the Passwords app does that.
      editable: false,
      canUpdatePassword: this.canUpdateEntry(entry),
    }
  }

  async codeLogins(
    _vaultId: string,
    page: URL,
    frame: FrameRef,
  ): Promise<LoginSummary[]> {
    const entries = await this.api.listCodes(
      page,
      await enclosingFrameURLs(frame),
    )
    return entries.map((entry) => ({
      id: loginId(entry.username, entry.domain),
      username: entry.username,
      title: entry.domain,
      host: entry.domain,
      hasCode: true,
    }))
  }

  /**
   * Reads the current code of an authenticator entry the helper offers for the page; macOS may ask
   * for Touch ID first.
   */
  async oneTimeCode(
    _vaultId: string,
    id: string,
    requested: URL | null,
    frame?: FrameRef,
  ): Promise<OneTimeCode> {
    const { username, site } = parseLoginId(id)
    if (!requested && !isHostName(site))
      throw new VaultError("The login has no site", "unknownLogin")
    const page = requested ?? new URL(`https://${site}`)
    const enclosingFrames = await enclosingFrameURLs(frame)
    // The menu's IDs name the entry's own domain; the popup's name the login's site.
    const entry = await lookUpListed(async (options) =>
      codeEntryFor(
        await this.api.listCodes(page, enclosingFrames, options),
        username,
        site,
      ),
    )
    return { code: await this.api.readCode(page, enclosingFrames, entry) }
  }

  /**
   * The helper names a site by its host name, so an IPv6 address cannot be stored. A login for a
   * local or reserved name, such as `localhost` or `.local`, may be acknowledged without being
   * stored; the listing check after a save reports that.
   */
  canSave(url: URL): boolean {
    return isHostName(url.hostname)
  }

  /**
   * Offers a login to Apple Passwords. macOS shows its own confirmation; the helper answers once
   * the user has chosen, and the answer does not say what was chosen, so the result is checked by
   * listing. Without a user name macOS asks for one, so only a new entry shows the login was
   * stored; an update of an existing login cannot be told from a cancelled save. Logins it cannot
   * store are refused before the confirmation is shown.
   */
  save(_vaultId: string, login: NewLogin): Promise<void> {
    if (!login.url || !this.canSave(login.url))
      return Promise.reject(new VaultError("Not a host name", "invalidSite"))
    const host = login.url.hostname
    const username = login.username.trim()
    const { password } = login
    // The helper stores a login only for a bare host name. Given a port or a scheme, macOS still
    // asks to save it but stores nothing (macOS 27.0), so a login for an address with a port is
    // saved for its host.
    return this.offer({
      host,
      username,
      password,
      send: () =>
        username
          ? this.api.saveLogin(host, username, password)
          : this.api.saveLoginAskingForUsername(host, password),
      notStored: () =>
        new VaultError(
          "Apple Passwords did not store the login",
          "apple.notSaved",
        ),
    })
  }

  /**
   * Gives the login its ID names the new password, and the username given when there is one. The
   * helper changes a username only together with the password, and keeps the login's site.
   * Resolves to the login's ID afterwards, which includes its username.
   */
  async update(_vaultId: string, id: string, login: NewLogin): Promise<string> {
    const current = siteLoginOf(id)
    // The helper gives the login whatever username is sent, an empty one too.
    const username = login.username.trim() || current.username
    const { password } = login
    const renamed = username !== current.username
    await this.offer({
      host: current.site,
      updating: true,
      username,
      password,
      send: () => this.api.changeLogin(current, { username, password }),
      notStored: () =>
        renamed
          ? new VaultError(
              "Apple Passwords did not change the username",
              "apple.usernameUnchanged",
            )
          : new VaultError(
              "Apple Passwords did not store the login",
              "apple.notSaved",
            ),
    })
    return loginId(username, current.site)
  }

  /** Apple suggests related sites too. Only count sites on the login itself, in any order. */
  private async savedForHost(
    host: string,
    options?: ListingOptions,
  ): Promise<Entry[]> {
    const { logins } = await this.api.listLogins(host, options)
    // Only the requested host can lose www. A saved www site stays distinct from its parent.
    const requestedHost = host.toLowerCase()
    const storedHost = storedHostOf(host)
    return logins.filter((entry) =>
      entry.sites.some((site) => {
        const savedHost = passwordHost(site)
        return savedHost === requestedHost || savedHost === storedHost
      }),
    )
  }

  /**
   * Check before deduplicating for display, since the helper cannot select between duplicates. A
   * login saved for `host` exactly comes before one that differs by a leading `www.`.
   */
  private async uniqueLoginForHost(
    host: string,
    username: string,
    options?: ListingOptions,
  ): Promise<Entry | undefined> {
    const candidates = (await this.savedForHost(host, options)).filter(
      (candidate) => candidate.username === username,
    )
    const exact = candidates.filter((candidate) =>
      candidate.sites.some((site) => passwordHost(site) === host.toLowerCase()),
    )
    const [entry, other] = exact.length ? exact : candidates
    if (other)
      throw new VaultError(
        "Several Apple logins match the username and site",
        "apple.passwordMismatch",
      )
    return entry
  }

  /** Sends a login with `send`, then checks the listing of `host` for it. */
  private offer({
    host,
    updating = false,
    username,
    password,
    send,
    notStored,
  }: {
    host: string
    updating?: boolean
    username: string
    password: string
    send: () => Promise<void>
    notStored: () => VaultError
  }): Promise<void> {
    // The helper drops a save without a password before asking on the Mac, and answers nothing
    // that says so; refusing it here gives the reason.
    if (!password) {
      return Promise.reject(
        new VaultError(
          "Apple Passwords needs a password",
          "apple.emptyPassword",
        ),
      )
    }
    if (
      !username &&
      !this.helper.capabilities?.canSaveAccountWithEmptyUserName
    ) {
      return Promise.reject(
        new VaultError(
          "Apple Passwords needs a username",
          "apple.emptyUsername",
        ),
      )
    }
    return this.saveQueue(async () => {
      const entryKey = (entry: Entry) => loginId(entry.username, entry.site)
      const entriesBefore = username
        ? new Set<string>()
        : new Set((await this.savedForHost(host)).map(entryKey))
      await send()
      for (const delay of SAVE_CHECK_DELAYS_MS) {
        await new Promise((resolve) => setTimeout(resolve, delay))
        const saved = await this.savedForHost(host)
        const stored = saved.some((entry) => {
          // A change keeps the site named by the login ID, even when a new save would drop www.
          if (updating && entry.site !== host) return false
          return username
            ? entry.username === username
            : !entriesBefore.has(entryKey(entry))
        })
        if (stored) return
      }
      if (!username) {
        throw new VaultError(
          "Whether Apple Passwords stored the login cannot be told",
          "apple.saveUnconfirmed",
        )
      }
      throw notStored()
    })
  }

  async findExisting(
    _vaultId: string,
    page: URL,
    username: string,
  ): Promise<ExistingLogin | null> {
    const entry = await this.uniqueLoginForHost(page.hostname, username.trim())
    return entry
      ? {
          loginId: loginId(entry.username, entry.site),
          samePassword: undefined,
        }
      : null
  }

  /** Ends the session and the helper process, so pairing again shows a new code. */
  async lock(): Promise<void> {
    this.helper.lock()
  }

  async lockAll(): Promise<void> {
    await this.lock()
  }

  /** Opens the Passwords app, searching for a site when one is given. */
  openPasswordsApp(site?: string): Promise<void> {
    return site && isHostName(site)
      ? this.api.openAppSearching(site)
      : this.api.openApp()
  }

  /** Opens the Passwords app's form for a new password, with the site filled in. */
  openNewPasswordSheet(site: string): Promise<void> {
    return this.api.openNewPasswordForm(site)
  }

  /**
   * The Passwords app asks on the Mac which login gets a key. Before pairing the vault is offered
   * for every site it stores logins for, since pairing comes first.
   */
  private get setsUpCodeInApp(): boolean {
    return (
      !this.helper.paired || Boolean(this.helper.capabilities?.scanForOTPURI)
    )
  }

  codeSetup(_vaultId: string, page: URL): CodeSetup | null {
    return this.canSave(page) && this.setsUpCodeInApp ? "app" : null
  }

  /** Hands an `otpauth://` URI to the Passwords app, which asks which login of the site gets it. */
  async setUpCode(
    _vaultId: string,
    _loginId: string | null,
    page: URL,
    uri: string,
  ): Promise<void> {
    if (!this.canSave(page)) {
      throw new VaultError(
        "Apple Passwords does not store logins for this host",
        "apple.unsupportedSite",
      )
    }
    await this.api.openCodeSetup(page.hostname, uri)
  }
}

/** A login's username and site from its ID; a login read from the helper always has a site. */
function siteLoginOf(id: string): { username: string; site: string } {
  const login = parseLoginId(id)
  if (!isHostName(login.site))
    throw new VaultError("The login has no site", "unknownLogin")
  return login
}

/**
 * The URLs of the frames around a frame, innermost first, which the helper takes after the frame's
 * own URL when it lists one-time codes. A top frame has none, and so does a request from the popup,
 * which names no frame; without the tab's frame tree none are known.
 */
async function enclosingFrameURLs(frame?: FrameRef): Promise<string[]> {
  if (!frame || frame.frameId === 0) return []
  const frames = await browser.webNavigation
    .getAllFrames({ tabId: frame.tabId })
    .catch(() => null)
  const byId = new Map((frames ?? []).map((each) => [each.frameId, each]))
  const urls: string[] = []
  let parent = byId.get(frame.frameId)?.parentFrameId ?? -1
  while (parent >= 0 && urls.length < byId.size) {
    const enclosing = byId.get(parent)
    if (!enclosing) break
    urls.push(enclosing.url)
    parent = enclosing.parentFrameId
  }
  return urls
}
