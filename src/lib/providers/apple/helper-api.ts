import { isHostName } from "@/lib/site"
import { VaultError } from "../types"
import {
  HelperListings,
  type ListingOptions,
  type SiteListing,
} from "./helper-listings"
import type { HelperSession } from "./helper-session"
import {
  type CodeEntry,
  codeEntryOf,
  type LoginKey,
  passwordIn,
  TOTP_SOURCE,
} from "./listing"
import {
  type CommandSession,
  HelperCommands,
  type LoginFields,
} from "./protocol-commands"
import { entriesOf } from "./protocol-replies"

export type { ListingOptions, SiteListing } from "./helper-listings"

/** The parts of the session the commands run in. */
export type HelperApiSession = CommandSession &
  Pick<
    HelperSession,
    | "ensureConnected"
    | "capabilities"
    | "paired"
    | "onChange"
    | "onCodesChanged"
  >

/** Adapts command replies to logins and codes. AppleProvider decides which belong to a page. */
export class HelperApi {
  private readonly commands: HelperCommands
  private readonly listings: HelperListings

  constructor(private readonly session: HelperApiSession) {
    this.commands = new HelperCommands(session)
    this.listings = new HelperListings(this.commands)
    session.onChange(() => this.listings.clear())
    session.onCodesChanged(() => this.listings.clear())
  }

  /**
   * Command 3, which needs no pairing: whether Passwords keeps logins for a host. Apple's extension
   * asks it to choose the icon it shows in a sign-in field.
   */
  async keepsLogins(host: string, parentId?: number): Promise<boolean> {
    if (!isHostName(host)) return false
    const reply = await this.commands.getSiteStatus(host, parentId)
    return reply.payload === "RememberLoginAndPassword"
  }

  /** Command 4: the logins saved for a host, and whether the site is set never to save. */
  async listLogins(
    host: string,
    options: ListingOptions = {},
  ): Promise<SiteListing> {
    // The helper has crashed on a request with an empty URL, which also ends the session.
    if (!isHostName(host)) return { logins: [], neverSaved: false }
    return this.listings.listLogins(host, options)
  }

  /**
   * Command 5: a login's password, or null when the helper returned no password. macOS
   * asks for Touch ID first; with the prompt dismissed the helper never answers, so this waits
   * without a timeout and a newer read replaces it.
   */
  async readPassword(
    { site, username, service }: LoginKey,
    parentId?: number,
  ): Promise<string | null> {
    if (service && !service.title)
      throw new VaultError(
        "No service title to confirm",
        "apple.passwordMismatch",
      )
    const reply = await this.commands.getPasswordForLoginName(
      site,
      username,
      parentId,
    )
    const password = passwordIn(reply, username, site, service)
    if (password === undefined)
      throw new VaultError(
        "The password reply did not uniquely identify the login",
        "apple.passwordMismatch",
      )
    return password
  }

  /**
   * Command 6: adds a login for a host, or gives the host's login with this username the new
   * password. An empty username asks macOS to collect the name in its confirmation prompt.
   */
  async saveLogin(
    host: string,
    username: string,
    password: string,
    parentId?: number,
  ): Promise<void> {
    await this.offerLogin(
      { NURL: host, NUSR: username, NPWD: password },
      parentId,
    )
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
    parentId?: number,
  ): Promise<void> {
    await this.offerLogin(
      {
        URL: login.site,
        USR: login.username,
        NURL: login.site,
        NUSR: change.username,
        NPWD: change.password,
      },
      parentId,
    )
  }

  /**
   * Sends a command 6. `URL` and `USR` name the login to change; without them the helper looks up
   * `NURL` and `NUSR`. It takes `URL` and `NURL` as a bare host name and stores nothing for one with
   * a port or a scheme, and it does not compare `PWD` (macOS 27.0). The helper answers once the
   * user has chosen, and the answer does not say what was chosen.
   */
  private async offerLogin(
    fields: LoginFields,
    parentId?: number,
  ): Promise<void> {
    try {
      await this.commands.setPasswordForLogin(fields, parentId)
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
    await this.session.ensureConnected(options.trace?.id)
    const canList =
      this.session.capabilities?.canFillCodes && isHostName(page.hostname)
    if (!canList) return []
    return this.listings.listCodes(page, enclosingFrames, options)
  }

  /**
   * Command 17: the current code of an authenticator entry `listCodes` listed for the frame.
   * macOS asks for Touch ID first, so this waits without a timeout and a newer read replaces it.
   */
  async readCode(
    page: URL,
    enclosingFrames: string[],
    entry: CodeEntry,
    parentId?: number,
  ): Promise<string> {
    const reply = await this.commands.getOneTimeCode(
      [page.href, ...enclosingFrames],
      entry.username,
      parentId,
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
    this.commands.launchPasswordsApp()
  }

  /** Command 13: opens the Passwords app with a search for a site's logins. */
  async openAppSearching(site: string): Promise<void> {
    if (!isHostName(site))
      throw new VaultError("Not a web address", "invalidSite")
    await this.session.ensureConnected()
    this.commands.launchPasswordsApp({
      searchQueryURL: `https://${site}`,
    })
  }

  /** Command 13: opens the Passwords app's form for a new password, with the site filled in. */
  async openNewPasswordForm(site: string): Promise<void> {
    await this.session.ensureConnected()
    if (!this.session.capabilities?.canOpenNewPasswordForm) {
      throw new VaultError(
        "This Passwords app cannot open its new password form",
        "apple.unsupported",
      )
    }
    if (!isHostName(site))
      throw new VaultError("Not a web address", "invalidSite")
    this.commands.launchPasswordsApp({
      newPasswordWithSuggestedURL: `https://${site}`,
    })
  }

  /**
   * Command 13: hands an `otpauth://` URI found on a page to the Passwords app, which asks on the
   * Mac which login of the site gets it.
   */
  async openCodeSetup(host: string, uri: string): Promise<void> {
    if (!this.session.paired || !this.session.capabilities?.canSetUpCodes)
      throw new VaultError("Apple Passwords cannot set up codes now", "locked")
    this.commands.launchPasswordsApp({
      setUpTOTPPageURL: host,
      setUpTOTPURI: uri,
    })
  }
}
