import type { ErrorCode } from "@/lib/error-codes"
import { equivalentDomainsOf } from "@/lib/matching"
import { serialQueue } from "@/lib/serial-queue"
import { getSettings } from "@/lib/settings"
import {
  isHostName,
  isPartOfSite,
  parseUrl,
  savedWebUrl,
  savedWebUrls,
  searchSite,
  withScheme,
} from "@/lib/site"
import { parentArg, traceStep } from "@/lib/trace-method"
import {
  type CodeSetup,
  type Credential,
  type ExistingLogin,
  type FrameRef,
  type ListOptions,
  type LoginDetails,
  type LoginSummary,
  type LoginUpdate,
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
  identifyLogins,
  isCodeFor,
  type ListedLogin,
  type LoginKey,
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

/** Compare only the two primary addresses already used for the same login ID. */
function differsOnlyByPort(first: string, second: string) {
  const a = parseUrl(withScheme(first.trim(), "https"))
  const b = parseUrl(withScheme(second.trim(), "https"))
  if (!a || !b || a.port === b.port) return false
  a.port = ""
  b.port = ""
  return a.href === b.href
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
  trace?: ListingOptions["trace"],
): Promise<Found> {
  try {
    return await lookUp({ recent: true, ...(trace && { trace }) })
  } catch (error) {
    const mayBeOutdated =
      error instanceof VaultError && OUTDATED_FINDINGS.has(error.code)
    if (!mayBeOutdated) throw error
    return lookUp(trace ? { trace } : {})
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
    options: ListOptions & { includeUrls?: boolean } = {},
  ): Promise<LoginSummary[]> {
    const listing = options.trace ? { trace: options.trace } : undefined
    const logins = this.listForPage(page.hostname, listing)
    const lookupCodes = () =>
      listing
        ? this.api.listCodes(page, [], listing)
        : this.api.listCodes(page, [])
    const [entries, codes] = await Promise.all([
      logins,
      options.withoutCodes
        ? []
        : lookupCodes().catch(() => {
            if (listing) listing.trace.result.codeLookupFailed = true
            return []
          }),
    ])
    // A port can rank a named service but never determines which password to fill.
    if (page.port) {
      const exact = ({ entry, service }: ListedLogin) =>
        entry.site === page.hostname && service?.port === page.port
      entries.sort((a, b) => Number(exact(b)) - Number(exact(a)))
    }
    const loginsForPage = entries.map(
      ({ id, entry, service, serviceSites }) => {
        const url = savedWebUrl(entry.sites[0])
        return {
          id,
          ...(url?.port && { port: url.port }),
          ...(options.includeUrls && {
            openUrls: savedWebUrls(serviceSites ?? entry.sites),
          }),
          username: entry.username,
          title: service?.port
            ? `${entry.customTitle ?? entry.site} (:${service.port})`
            : entry.customTitle || entry.site,
          host: entry.site,
          // passwordIn requires a title to verify a shared account's service.
          ...(service && !service.title && { canReadPassword: false }),
          ...(entry.sites.length > 1 ? { hosts: hostsOf(entry) } : {}),
          canUpdatePassword: !service && this.canUpdateEntry(entry),
          // A deferred lookup can resolve undefined. False also rules out ambiguous codes.
          hasCode:
            !service &&
            (options.withoutCodes
              ? undefined
              : codes.some((code) =>
                  isCodeFor(code, entry.username, entry.site),
                )),
        }
      },
    )
    const detail = options.trace?.detail
    if (options.withoutCodes)
      detail?.log("apple.skipCodes", { withoutCodes: true })
    else
      detail?.log("apple.codes", {
        items: codes.length,
        withCodes: loginsForPage.filter((login) => login.hasCode).length,
        codeLookupFailed: !!options.trace?.result.codeLookupFailed,
      })
    return loginsForPage
  }

  /** Before pairing, whether Passwords keeps logins for the page, by the helper's own matching. */
  async keepsLoginsFor(
    _vaultId: string,
    page: URL,
    parentId?: number,
  ): Promise<boolean> {
    const { phase } = this.helper.getState()
    if (phase !== "unpaired" && phase !== "awaitingCode") return false
    return this.api.keepsLogins(page.hostname, parentId)
  }

  /** The helper looks logins up by site only, so a search must be a site's address. */
  async search(
    vaultId: string,
    query: string,
    trace?: ListOptions["trace"],
  ): Promise<SearchResults> {
    const site = searchSite(query)
    if (trace) trace.result.siteQuery = site !== null
    if (!site) return { logins: [] }
    if (trace) {
      trace.result.url = (site.origin + site.pathname).slice(0, 4096)
    }
    return {
      logins: await this.logins(vaultId, site, { trace, includeUrls: true }),
    }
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
  ): Promise<ListedLogin[]> {
    const { equivalentDomains } = await getSettings()
    const hosts = [host, ...equivalentDomainsOf(host, equivalentDomains)]
    const stats = options?.trace?.result
    if (stats) {
      stats.hosts = hosts.filter(isHostName).length
      stats.skippedHosts = hosts.length - stats.hosts
      options?.trace?.detail?.log("apple.hosts", {
        hosts: stats.hosts,
        skippedHosts: stats.skippedHosts,
      })
    }
    const listings = await Promise.all(
      hosts.map(async (listedHost) => ({
        listedHost,
        logins: (await this.api.listLogins(listedHost, options)).logins,
      })),
    )
    const accepted: Entry[] = []
    let siteFiltered = 0
    for (const { listedHost, logins } of listings) {
      for (const entry of logins) {
        if (
          listedHost === host ||
          entry.sites.some((site) => {
            const savedHost = passwordHost(site)
            return savedHost !== null && isPartOfSite(savedHost, listedHost)
          })
        )
          accepted.push(entry)
        else siteFiltered++
      }
    }
    let differentSiteDuplicates = 0
    let portCollisions = 0
    const distinct = identifyLogins(accepted, (kept, other) => {
      if (!stats) return
      const first = kept.sites[0]
      const next = other.sites[0]
      if (first !== undefined && next !== undefined && first !== next) {
        differentSiteDuplicates++
        if (differsOnlyByPort(first, next)) portCollisions++
      }
    })
    if (stats) {
      const candidates = accepted.length + siteFiltered
      stats.candidates = candidates
      stats.siteFiltered = siteFiltered
      stats.duplicates = accepted.length - distinct.length
      options?.trace?.detail?.log("apple.merge", {
        candidates,
        siteFiltered,
        duplicates: stats.duplicates,
        matches: distinct.length,
      })
      if (stats.duplicates) {
        stats.differentSiteDuplicates = differentSiteDuplicates
        stats.portCollisions = portCollisions
      }
      if (distinct.length)
        stats.secondaryHostMatches = distinct.filter(
          ({ entry }) =>
            entry.site !== host &&
            entry.sites.some(
              (site, index) => index > 0 && passwordHost(site) === host,
            ),
        ).length
    }
    return distinct
  }

  /** Page fills must still match the ID offered to that page. Popup reads recheck the saved host. */
  private async listedLogin(
    host: string | null,
    key: LoginKey,
    options?: ListingOptions,
  ): Promise<Entry | undefined> {
    const { username, site, service } = key
    const id = loginId(username, site, service)
    if (host !== null)
      return (await this.listForPage(host, options)).find(
        (login) => login.id === id,
      )?.entry
    const { logins } = await this.api.listLogins(site, options)
    const primary = logins.filter(
      (entry) => entry.username === username && entry.site === site,
    )
    if (service)
      return identifyLogins(primary).find((login) => login.id === id)?.entry
    if (primary.length === 1) return primary[0]
    return this.uniqueLoginForHost(site, username, options)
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
    trace?: ListingOptions["trace"],
  ): Promise<LoginKey> {
    const key = siteLoginOf(id)
    const host = page?.hostname ?? null
    await lookUpListed(async (options) => {
      if (!(await this.listedLogin(host, key, options)))
        throw new VaultError("The login does not match this page", "notFound")
    }, trace)
    return key
  }

  /** macOS asks for Touch ID first. Keep the username if the read returns no password. */
  async credential(
    _vaultId: string,
    id: string,
    page: URL | null,
    trace?: ListingOptions["trace"],
  ): Promise<Credential> {
    const key = await this.loginForPage(id, page, trace)
    const password = await this.api.readPassword(key, trace?.id)
    return { username: key.username, password: password ?? "" }
  }

  /** The user name is part of the listing, which macOS gives without Touch ID. */
  async username(
    _vaultId: string,
    id: string,
    page: URL,
    trace?: ListingOptions["trace"],
  ): Promise<string> {
    return (await this.loginForPage(id, page, trace)).username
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

  @traceStep("passwords.details", {
    parent: 3,
    result: (details: LoginDetails) => ({
      hasCode: !!details.hasCode,
      items: details.uris.length,
    }),
  })
  async details(
    _vaultId: string,
    id: string,
    page: URL | null,
    parentId?: number,
  ): Promise<LoginDetails> {
    const options =
      parentId === undefined
        ? undefined
        : { trace: { id: parentId, result: {} } }
    const key = siteLoginOf(id)
    const { username, site, service } = key
    const target = page ?? new URL(`https://${site}`)
    const [entry, codes] = await Promise.all([
      this.listedLogin(page?.hostname ?? null, key, options),
      service
        ? []
        : this.api
            .listCodes(target, [], ...(options ? [options] : []))
            .catch(() => []),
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
      canUpdatePassword: !service && this.canUpdateEntry(entry),
    }
  }

  async codeLogins(
    _vaultId: string,
    page: URL,
    frame: FrameRef,
    parentId?: number,
  ): Promise<LoginSummary[]> {
    const entries = await this.api.listCodes(
      page,
      await enclosingFrameURLs(frame),
      ...(parentId === undefined
        ? []
        : [{ trace: { id: parentId, result: {} } }]),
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
    trace?: ListingOptions["trace"],
  ): Promise<OneTimeCode> {
    const { username, site, service } = parseLoginId(id)
    if (service)
      throw new VaultError(
        "The code cannot identify a service",
        "apple.ambiguousCode",
      )
    if (!requested && !isHostName(site))
      throw new VaultError("The login has no site", "unknownLogin")
    const page = requested ?? new URL(`https://${site}`)
    const enclosingFrames = await enclosingFrameURLs(frame)
    // The menu's IDs name the entry's own domain; the popup's name the login's site.
    const entry = await lookUpListed(
      async (options) =>
        codeEntryFor(
          await this.api.listCodes(page, enclosingFrames, options),
          username,
          site,
        ),
      trace,
    )
    return {
      code: await this.api.readCode(
        page,
        enclosingFrames,
        entry,
        ...(trace ? [trace.id] : []),
      ),
    }
  }

  /**
   * The helper names a site by its host name, so an IPv6 address cannot be stored. A login for a
   * local or reserved name, such as `localhost` or `.local`, may be acknowledged without being
   * stored; the listing check after a save reports that.
   */
  canSave(url: URL): boolean {
    return isHostName(url.hostname)
  }

  async save(
    _vaultId: string,
    login: NewLogin,
    _attempt?: string,
    parentId?: number,
  ): Promise<void> {
    if (!login.url || !this.canSave(login.url))
      throw new VaultError("Not a host name", "invalidSite")
    // macOS accepts only the bare hostname, even on pages with a port.
    await this.offer(
      login.url.hostname,
      login.username.trim(),
      login.password,
      undefined,
      parentId,
    )
  }

  async update(
    _vaultId: string,
    id: string,
    login: NewLogin,
    parentId?: number,
  ): Promise<LoginUpdate> {
    const current = siteLoginOf(id)
    if (current.service)
      throw new VaultError(
        "The helper cannot update a specific service",
        "apple.passwordMismatch",
      )
    const username = login.username.trim() || current.username
    const confirmed = await this.offer(
      current.site,
      username,
      login.password,
      current.username,
      parentId,
    )
    return { loginId: loginId(username, current.site), confirmed }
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
    return uniqueSavedLogin(
      await this.savedForHost(host, options),
      host,
      username,
    )
  }

  /**
   * macOS acknowledges the prompt even when cancelled. Only a new entry can confirm
   * a save or rename. A password-only edit cannot be verified from a listing.
   */
  @traceStep("passwords.offer", {
    parent: 4,
    result: (confirmed: boolean) => ({ confirmed }),
  })
  private async offer(
    host: string,
    username: string,
    password: string,
    previousUsername?: string,
    parentId?: number,
  ): Promise<boolean> {
    if (!password)
      throw new VaultError(
        "Apple Passwords needs a password",
        "apple.emptyPassword",
      )
    if (!username && !this.helper.capabilities?.canSaveWithoutUsername)
      throw new VaultError(
        "Apple Passwords needs a username",
        "apple.emptyUsername",
      )

    return this.saveQueue(async () => {
      const updating = previousUsername !== undefined
      const passwordOnly = updating && previousUsername === username
      const entryKey = (entry: Entry) => loginId(entry.username, entry.site)
      const options =
        parentId === undefined
          ? undefined
          : { trace: { id: parentId, result: {} } }
      const before = await this.savedForHost(host, options)
      const target = previousUsername ?? username
      // A save can overwrite an existing login too. Recheck inside the queue,
      // including password-only updates submitted with a previously unique ID.
      uniqueSavedLogin(before, host, target)
      const existing = new Set(before.map(entryKey))
      if (updating) {
        if (!passwordOnly && existing.has(loginId(username, host)))
          throw new VaultError(
            "The new name already exists",
            "apple.passwordMismatch",
          )
        await this.api.changeLogin(
          { site: host, username: previousUsername },
          { username, password },
          ...parentArg(parentId),
        )
      } else {
        await this.api.saveLogin(
          host,
          username,
          password,
          ...parentArg(parentId),
        )
      }

      for (const delay of SAVE_CHECK_DELAYS_MS) {
        await new Promise((resolve) => setTimeout(resolve, delay))
        const saved = await this.savedForHost(host, options)
        const matches = saved.filter((entry) =>
          updating
            ? entry.site === host && entry.username === username
            : !username || entry.username === username,
        )
        if (passwordOnly && matches.length) return false
        if (matches.some((entry) => !existing.has(entryKey(entry)))) return true
        if (username && matches.length) break
      }
      if (
        !username ||
        (!updating && before.some((entry) => entry.username === username))
      )
        throw new VaultError(
          "The save could not be confirmed",
          "apple.saveUnconfirmed",
        )
      if (updating && !passwordOnly)
        throw new VaultError(
          "Apple Passwords did not change the username",
          "apple.usernameUnchanged",
        )
      throw new VaultError(
        "Apple Passwords did not store the login",
        "apple.notSaved",
      )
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
      !this.helper.paired || (this.helper.capabilities?.canSetUpCodes ?? false)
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

function uniqueSavedLogin(entries: Entry[], host: string, username: string) {
  const candidates = entries.filter(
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

/** A login's username and site from its ID; a login read from the helper always has a site. */
function siteLoginOf(id: string): LoginKey {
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
