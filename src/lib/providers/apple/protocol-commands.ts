import type { HelperSession } from "./helper-session"
import { Cmd } from "./protocol"
import * as messages from "./protocol-messages"

export type { LoginFields } from "./protocol-messages"

export type CommandSession = Pick<HelperSession, "ask" | "query" | "post">

const LIST_OPTIONS = { timeoutMs: 15_000 }
// A new read supersedes the previous wait, even if macOS never replies.
const READ_OPTIONS = { timeoutMs: null, newestOnly: true }

function withParent<T extends object>(options: T, parentId?: number) {
  return parentId === undefined ? options : { ...options, parentId }
}

const listingOptions = (parentId?: number) => withParent(LIST_OPTIONS, parentId)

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
    return this.session.ask(
      messages.siteStatusMessage(host),
      listingOptions(parentId),
    )
  }

  getLoginNamesForUrl(
    host: string,
    parentId?: number,
    includeLoginLabels?: boolean,
  ) {
    const { body, ...request } = messages.loginNamesQuery(host)
    const options = listingOptions(parentId)
    return this.session.query(
      request,
      body,
      includeLoginLabels ? { ...options, includeLoginLabels } : options,
    )
  }

  getPasswordForLoginName(site: string, username: string, parentId?: number) {
    const { body, ...request } = messages.passwordQuery(site, username)
    return this.session.query(request, body, withParent(READ_OPTIONS, parentId))
  }

  getOneTimeCodes(frameURLs: string[], parentId?: number) {
    const { body, ...request } = messages.oneTimeCodesQuery(frameURLs)
    return this.session.query(request, body, listingOptions(parentId))
  }

  setPasswordForLogin(fields: messages.LoginFields, parentId?: number) {
    const { body, ...request } = messages.saveLoginQuery(fields)
    return this.session.query(
      request,
      body,
      withParent(messages.SAVE_OPTIONS, parentId),
    )
  }

  getOneTimeCode(frameURLs: string[], username: string, parentId?: number) {
    const { body, ...request } = messages.oneTimeCodeQuery(frameURLs, username)
    return this.session.query(request, body, withParent(READ_OPTIONS, parentId))
  }

  launchPasswordsApp(fields?: LaunchFields): void {
    this.session.post({ cmd: Cmd.LaunchPasswordsApp, ...fields })
  }
}
