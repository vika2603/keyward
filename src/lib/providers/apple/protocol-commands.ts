import type { HelperSession } from "./helper-session"
import { Cmd } from "./protocol"
import {
  type LoginFields,
  loginNamesQuery,
  oneTimeCodeQuery,
  oneTimeCodesQuery,
  passwordQuery,
  SAVE_OPTIONS,
  saveLoginQuery,
  siteStatusMessage,
} from "./protocol-messages"

export type { LoginFields } from "./protocol-messages"

export type CommandSession = Pick<HelperSession, "ask" | "query" | "post">

const LIST_OPTIONS = { timeoutMs: 15_000 }
// A new read supersedes the previous wait, even if macOS never replies.
const READ_OPTIONS = { timeoutMs: null, newestOnly: true }

function listingOptions(parentId?: number) {
  return parentId !== undefined ? { ...LIST_OPTIONS, parentId } : LIST_OPTIONS
}

type LaunchFields =
  | {
      searchQueryURL: string
      newPasswordWithSuggestedURL?: never
      setUpTOTPPageURL?: never
      setUpTOTPURI?: never
    }
  | {
      searchQueryURL?: never
      newPasswordWithSuggestedURL: string
      setUpTOTPPageURL?: never
      setUpTOTPURI?: never
    }
  | {
      searchQueryURL?: never
      newPasswordWithSuggestedURL?: never
      setUpTOTPPageURL: string
      setUpTOTPURI: string
    }

/** Standard messages issued by HelperApi. Matching and interpretation live above this layer. */
export class HelperCommands {
  constructor(private readonly session: CommandSession) {}

  getSiteStatus(host: string, parentId?: number) {
    return this.session.ask(siteStatusMessage(host), listingOptions(parentId))
  }

  getLoginNamesForUrl(
    host: string,
    parentId?: number,
    includeLoginLabels?: boolean,
  ) {
    const { body, ...request } = loginNamesQuery(host)
    const options = listingOptions(parentId)
    return this.session.query(
      request,
      body,
      includeLoginLabels ? { ...options, includeLoginLabels } : options,
    )
  }

  getPasswordForLoginName(site: string, username: string, parentId?: number) {
    const { body, ...request } = passwordQuery(site, username)
    return this.session.query(
      request,
      body,
      parentId === undefined ? READ_OPTIONS : { ...READ_OPTIONS, parentId },
    )
  }

  getOneTimeCodes(frameURLs: string[], parentId?: number) {
    const { body, ...request } = oneTimeCodesQuery(frameURLs)
    return this.session.query(request, body, listingOptions(parentId))
  }

  setPasswordForLogin(fields: LoginFields, parentId?: number) {
    const { body, ...request } = saveLoginQuery(fields)
    return this.session.query(
      request,
      body,
      parentId === undefined ? SAVE_OPTIONS : { ...SAVE_OPTIONS, parentId },
    )
  }

  getOneTimeCode(frameURLs: string[], username: string, parentId?: number) {
    const { body, ...request } = oneTimeCodeQuery(frameURLs, username)
    return this.session.query(
      request,
      body,
      parentId === undefined ? READ_OPTIONS : { ...READ_OPTIONS, parentId },
    )
  }

  launchPasswordsApp(fields?: LaunchFields): void {
    this.session.post({ cmd: Cmd.LaunchPasswordsApp, ...fields })
  }
}
