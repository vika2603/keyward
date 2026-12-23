import { serialQueue } from "@/lib/serial-queue"
import { isHostName } from "@/lib/site"
import { VaultError } from "../types"
import type { HelperSession } from "./helper-session"
import {
  type CodeEntry,
  codeEntryOf,
  type Entry,
  entryOf,
  passwordIn,
  TOTP_SOURCE,
} from "./listing"
import {
  Action,
  Cmd,
  entriesOf,
  isLoginEntry,
  isNeverSavedEntry,
  QueryStatus,
} from "./protocol"

const LIST_TIMEOUT_MS = 15_000
/**
 * How long a listing still tells which logins belong to a page. A login is chosen from a list the
 * helper gave moments ago, and asking for it again would only hold up the Touch ID prompt.
 */
const RECENT_LISTING_MS = 60_000
/** A save waits for the user to answer macOS's confirmation. */
const SAVE_TIMEOUT_MS = 10 * 60_000

/** The parts of the session the commands run in. */
export type HelperApiSession = Pick<
  HelperSession,
  | "ask"
  | "query"
  | "post"
  | "ensureConnected"
  | "capabilities"
  | "paired"
  | "onChange"
  | "onCodesChanged"
>

export interface ListingOptions {
  /** Takes the reply of the last minute, if there is one, to check a login it may have offered. */
  recent?: boolean
}

type Reply = Record<string, unknown>

interface SentListing {
  reply: Promise<Reply>
  /** When the reply came; null while it is on its way. */
  answeredAt: number | null
}

function isRecent({ answeredAt }: SentListing): boolean {
  return answeredAt !== null && Date.now() - answeredAt < RECENT_LISTING_MS
}

/** What the helper lists for a host. */
export interface SiteListing {
  logins: Entry[]
  /** Whether the user chose in the Passwords app never to save passwords for the site. */
  neverSaved: boolean
}

/**
 * The commands of Apple's Passwords helper, one method each. Connecting and pairing belong to
 * `HelperSession`, which the queries run in; which logins belong to a page is `AppleProvider`'s.
 */
export class HelperApi {
  /**
   * Apple's extension does not rely on the helper echoing the frame ID of a code listing, so code
   * listings go one at a time.
   */
  private readonly codeListings = serialQueue()
  /** The latest listings, by what each asks for. */
  private readonly listings = new Map<string, SentListing>()

  constructor(private readonly session: HelperApiSession) {
    session.onChange(() => this.listings.clear())
    session.onCodesChanged(() => this.listings.clear())
  }

  /**
   * Sends a listing, or shares the reply of the same one on its way: a page's code field, its menu
   * and the toolbar ask for the page's codes at once when pairing ends.
   */
  private list(
    request: string,
    { recent = false }: ListingOptions,
    send: () => Promise<Reply>,
  ): Promise<Reply> {
    const latest = this.listings.get(request)
    if (latest?.answeredAt === null || (recent && latest && isRecent(latest)))
      return latest.reply
    for (const [name, listing] of this.listings)
      if (listing.answeredAt !== null && !isRecent(listing))
        this.listings.delete(name)
    const listing: SentListing = { reply: send(), answeredAt: null }
    this.listings.set(request, listing)
    listing.reply.then(
      () => {
        listing.answeredAt = Date.now()
      },
      () => {
        if (this.listings.get(request) === listing)
          this.listings.delete(request)
      },
    )
    return listing.reply
  }

  /**
   * Command 3, which needs no pairing: whether Passwords keeps logins for a host. Apple's extension
   * asks it to choose the icon it shows in a sign-in field.
   */
  async keepsLogins(host: string): Promise<boolean> {
    if (!isHostName(host)) return false
    const reply = await this.session.ask(
      {
        cmd: Cmd.SiteStatus,
        payload: JSON.stringify({ TID: "CmdSetIconNTitle", URL: host }),
      },
      { timeoutMs: LIST_TIMEOUT_MS },
    )
    return reply.payload === "RememberLoginAndPassword"
  }

  /** Command 4: the logins saved for a host, and whether the site is set never to save. */
  async listLogins(
    host: string,
    options: ListingOptions = {},
  ): Promise<SiteListing> {
    // The helper has crashed on a request with an empty URL, which also ends the session.
    if (!isHostName(host)) return { logins: [], neverSaved: false }
    const reply = await this.list(`logins ${host}`, options, () =>
      this.session.query(
        { cmd: Cmd.GetLoginNamesForUrl, url: host },
        { ACT: Action.GhostSearch, URL: host },
        { timeoutMs: LIST_TIMEOUT_MS },
      ),
    )
    const entries = listedEntries(reply)
    return {
      logins: entries.filter(isLoginEntry).map((entry) => entryOf(entry, host)),
      neverSaved: entries.some(isNeverSavedEntry),
    }
  }

  /**
   * Command 5: a login's password, or null when it has none, as a login with only a passkey. macOS
   * asks for Touch ID first; with the prompt dismissed the helper never answers, so this waits
   * without a timeout and a newer read replaces it.
   */
  async readPassword(site: string, username: string): Promise<string | null> {
    const reply = await this.session.query(
      { cmd: Cmd.GetPasswordForLoginName, url: site },
      { ACT: Action.Search, URL: site, USR: username },
      { timeoutMs: null, newestOnly: true },
    )
    const password = passwordIn(reply, username, site)
    if (password === undefined)
      throw new VaultError(
        "The password reply did not uniquely identify the login",
        "apple.passwordMismatch",
      )
    return password
  }

  /**
   * Command 6: adds a login for a host, or gives the host's login with this username the new
   * password. macOS asks the user to confirm either, and asks nothing and changes nothing when the
   * password is the one saved.
   */
  async saveLogin(
    host: string,
    username: string,
    password: string,
  ): Promise<void> {
    await this.offerLogin({ NURL: host, NUSR: username, NPWD: password })
  }

  /** Command 6 without a username: macOS asks the user for one before it adds the login. */
  async saveLoginAskingForUsername(
    host: string,
    password: string,
  ): Promise<void> {
    await this.offerLogin({ NURL: host, NUSR: "", NPWD: password })
  }

  /**
   * Command 6 naming a saved login: gives it a new username and password once the user confirms.
   * The helper changes a login only when its password differs, so a username cannot change alone,
   * and it keeps the login's site. A login without a username cannot be named, so the helper looks
   * up the new username instead; a login it cannot find is added for the site.
   */
  async changeLogin(
    login: { site: string; username: string },
    change: { username: string; password: string },
  ): Promise<void> {
    await this.offerLogin({
      URL: login.site,
      USR: login.username,
      NURL: login.site,
      NUSR: change.username,
      NPWD: change.password,
    })
  }

  /**
   * Sends a command 6. `URL` and `USR` name the login to change; without them the helper looks up
   * `NURL` and `NUSR`. It takes `URL` and `NURL` as a bare host name and stores nothing for one with
   * a port or a scheme, and it does not compare `PWD` (macOS 27.0). The helper answers once the
   * user has chosen, and the answer does not say what was chosen.
   */
  private async offerLogin(fields: {
    URL?: string
    USR?: string
    NURL: string
    NUSR: string
    NPWD: string
  }): Promise<void> {
    try {
      await this.session.query(
        { cmd: Cmd.SetPasswordForLoginNameAndUrl },
        { ACT: Action.MaybeAdd, URL: "", USR: "", PWD: "", ...fields },
        // The helper answers a save as it answers a listing.
        { timeoutMs: SAVE_TIMEOUT_MS, replyCmd: Cmd.GetLoginNamesForUrl },
      )
    } finally {
      // A listing sent before the user chose cannot tell whether the login was stored.
      this.listings.clear()
    }
  }

  /**
   * Command 16: the authenticator entries the helper offers codes for in a frame. `page` is the
   * frame's URL and `enclosingFrames` the URLs of the frames around it, innermost first. Codes from
   * messages never reach the helper, so only entries with an authenticator key count.
   */
  async listCodes(
    page: URL,
    enclosingFrames: string[],
    options: ListingOptions = {},
  ): Promise<CodeEntry[]> {
    await this.session.ensureConnected()
    const canList =
      this.session.capabilities?.canFillOneTimeCodes &&
      isHostName(page.hostname)
    if (!canList) return []
    const frameURLs = [page.href, ...enclosingFrames]
    const reply = await this.list(`codes ${frameURLs.join(" ")}`, options, () =>
      this.codeListings(() =>
        this.session.query(
          { cmd: Cmd.GetOneTimeCodes },
          { ACT: Action.GhostSearch, TYPE: "oneTimeCodes", frameURLs },
          { timeoutMs: LIST_TIMEOUT_MS },
        ),
      ),
    )
    return listedEntries(reply)
      .filter((entry) => entry.source === TOTP_SOURCE)
      .map((entry) => codeEntryOf(entry, page.hostname))
  }

  /**
   * Command 17: the current code of an authenticator entry `listCodes` listed for the frame.
   * macOS asks for Touch ID first, so this waits without a timeout and a newer read replaces it.
   */
  async readCode(
    page: URL,
    enclosingFrames: string[],
    entry: CodeEntry,
  ): Promise<string> {
    const reply = await this.session.query(
      { cmd: Cmd.DidFillOneTimeCode },
      {
        ACT: Action.Search,
        TYPE: "oneTimeCodes",
        frameURLs: [page.href, ...enclosingFrames],
        ...(entry.username ? { username: entry.username } : {}),
      },
      { timeoutMs: null, newestOnly: true },
    )
    const match = entriesOf(reply).find((candidate) => {
      const listed = codeEntryOf(candidate, page.hostname)
      return (
        candidate.source === TOTP_SOURCE &&
        listed.username === entry.username &&
        listed.domain === entry.domain
      )
    })
    const code = match?.code
    if (typeof code !== "string" && typeof code !== "number")
      throw new VaultError("Apple Passwords returned no code", "noCode")
    return String(code)
  }

  /** Command 13: opens the Passwords app. */
  async openApp(): Promise<void> {
    await this.session.ensureConnected()
    this.session.post({ cmd: Cmd.LaunchPasswordsApp })
  }

  /** Command 13: opens the Passwords app with a search for a site's logins. */
  async openAppSearching(site: string): Promise<void> {
    if (!isHostName(site))
      throw new VaultError("Not a web address", "invalidSite")
    await this.session.ensureConnected()
    this.session.post({
      cmd: Cmd.LaunchPasswordsApp,
      searchQueryURL: `https://${site}`,
    })
  }

  /** Command 13: opens the Passwords app's form for a new password, with the site filled in. */
  async openNewPasswordForm(site: string): Promise<void> {
    await this.session.ensureConnected()
    if (!this.session.capabilities?.canOpenPasswordsAppToNewPasswordSheet) {
      throw new VaultError(
        "This Passwords app cannot open its new password form",
        "apple.unsupported",
      )
    }
    if (!isHostName(site))
      throw new VaultError("Not a web address", "invalidSite")
    this.session.post({
      cmd: Cmd.LaunchPasswordsApp,
      newPasswordWithSuggestedURL: `https://${site}`,
    })
  }

  /**
   * Command 13: hands an `otpauth://` URI found on a page to the Passwords app, which asks on the
   * Mac which login of the site gets it.
   */
  async openCodeSetup(host: string, uri: string): Promise<void> {
    if (!this.session.paired || !this.session.capabilities?.scanForOTPURI)
      throw new VaultError("Apple Passwords cannot set up codes now", "locked")
    this.session.post({
      cmd: Cmd.LaunchPasswordsApp,
      setUpTOTPPageURL: host,
      setUpTOTPURI: uri,
    })
  }
}

/** The entries of a listing reply; one with no results has none. */
function listedEntries(reply: Reply): Record<string, unknown>[] {
  return reply.STATUS === QueryStatus.NoResults ? [] : entriesOf(reply)
}
