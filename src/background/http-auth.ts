import { vaultsToOffer } from "@/lib/offered-vaults"
import { VaultError } from "@/lib/providers/types"
import { getSettings } from "@/lib/settings"
import type { HttpAuthView } from "./api"
import { webPage } from "./page"
import { PopupPromptGate, type PopupPromptLifecycle } from "./popup-prompt"
import type { Providers } from "./providers"

/**
 * The schemes answered with a login. NTLM and Negotiate sign in with the computer's own account
 * over several messages, which a login from a vault is not meant for.
 */
const ANSWERED_SCHEMES = new Set(["basic", "digest"])

/** What the browser reports of a request that asks for a login. */
export interface AuthChallenge {
  requestId: string
  tabId: number
  url: string
  scheme: string
  isProxy: boolean
  challenger: { host: string; port: number }
}

/** A login for the request, or nothing, which leaves the asking to the browser's own dialog. */
export type AuthAnswer = {
  authCredentials?: { username: string; password: string }
}

interface PendingAuth {
  requestId: string
  tabId: number
  page: URL
  /** The username of the login the site just refused for this request; null on its first ask. */
  refusedUsername: string | null
}

interface Login {
  username: string
  password: string
}

/** A login the user typed, sent for a request that has not finished yet. */
interface TypedLogin extends Login {
  requestId: string
  tabId: number
  page: URL
}

/**
 * Answers a site's request for a login through the browser's own sign-in dialog, as routers and
 * other admin pages ask, in the popup instead: with a login the user chooses there or one typed
 * into its form. Only a page the user opens is answered, never a request the page makes by itself,
 * and only with a login of the site's own address. One request waits for the user at a time;
 * others, and one whose popup closes without an answer, go to the browser's dialog.
 */
export class HttpAuth implements PopupPromptLifecycle {
  private readonly gate: PopupPromptGate<PendingAuth, AuthAnswer>
  /** The login sent last; asked again for its request, the site refused it. */
  private answered: { requestId: string; username: string } | null = null
  /** Offered for saving once its request finishes without being asked again. */
  private typed: TypedLogin | null = null

  constructor(
    private readonly providers: Providers,
    openChooser: () => Promise<void>,
    private readonly onTypedLoginAccepted: (
      tabId: number,
      page: URL,
      login: Login,
    ) => Promise<void>,
  ) {
    this.gate = new PopupPromptGate(openChooser, {
      onShowTimeout: () => ({}),
      onTimeout: () => ({}),
      onLeave: () => ({}),
    })
  }

  async respond(challenge: AuthChallenge): Promise<AuthAnswer> {
    const refused =
      this.answered?.requestId === challenge.requestId ? this.answered : null
    if (refused) this.answered = null
    if (this.typed?.requestId === challenge.requestId) this.typed = null
    if (
      this.gate.busy ||
      challenge.isProxy ||
      !ANSWERED_SCHEMES.has(challenge.scheme.toLowerCase())
    )
      return {}
    const page = webPage(challenge.url)
    if (!page || !isChallenger(page, challenge.challenger)) return {}
    if (!(await getSettings()).httpAuth) return {}
    return this.gate.ask({
      requestId: challenge.requestId,
      tabId: challenge.tabId,
      page,
      refusedUsername: refused?.username ?? null,
    })
  }

  /** A page request finished; a typed login it carried was accepted unless the site refused it. */
  completed(requestId: string, statusCode: number): void {
    const typed = this.typed
    if (typed?.requestId !== requestId) return
    this.typed = null
    if (statusCode === 401) return
    const { tabId, page, username, password } = typed
    void this.onTypedLoginAccepted(tabId, page, { username, password }).catch(
      () => {},
    )
  }

  /** A page request failed; a typed login it carried is not known to work. */
  failed(requestId: string): void {
    if (this.typed?.requestId === requestId) this.typed = null
  }

  /** Whether an HTTP auth challenge is currently awaiting user choice. */
  get active(): boolean {
    return this.gate.busy
  }

  /** The popup that lists the site's logins opened. */
  showing(): void {
    this.gate.showing()
  }

  /** The site that waits for a login and its logins in each vault; null once it stopped waiting. */
  async view(): Promise<HttpAuthView | null> {
    const pending = this.gate.current
    if (!pending) return null
    return {
      host: pending.page.host,
      encrypted: pending.page.protocol === "https:",
      vaults: vaultsToOffer(await this.providers.loginsForPage(pending.page)),
      refusedUsername: pending.refusedUsername,
    }
  }

  /** Signs in with a login that the vault keeps for the waiting site. */
  async answer(vaultId: string, loginId: string): Promise<void> {
    await this.gate.answer(async (pending) => {
      const vaults = await this.providers.vaultsForPage(pending.page)
      if (!vaults.some((vault) => vault.id === vaultId))
        throw new VaultError(
          "The vault does not serve this site",
          "unknownVault",
        )
      const credential = await this.providers
        .providerOf(vaultId)
        .credential(vaultId, loginId, pending.page)
      if (!credential.password)
        throw new VaultError("The login has no password", "noPassword")
      this.answered = {
        requestId: pending.requestId,
        username: credential.username,
      }
      return {
        authCredentials: {
          username: credential.username,
          password: credential.password,
        },
      }
    })
  }

  /** Signs in with a login the user typed; once the site accepts it, it is offered for saving. */
  async answerTyped(username: string, password: string): Promise<void> {
    await this.gate.answer(async (pending) => {
      this.answered = { requestId: pending.requestId, username }
      this.typed = {
        requestId: pending.requestId,
        tabId: pending.tabId,
        page: pending.page,
        username,
        password,
      }
      return { authCredentials: { username, password } }
    })
  }

  /** Leaves the asking to the browser's own dialog. */
  decline(): void {
    this.gate.settle({})
  }

  /** The popup closed; a login being read for the site still goes to it. */
  leave(): void {
    this.gate.leave()
  }
}

/** Whether the server asking is the one at the page's address, as for any request but a proxy's. */
function isChallenger(
  page: URL,
  challenger: AuthChallenge["challenger"],
): boolean {
  const port = Number(page.port) || (page.protocol === "https:" ? 443 : 80)
  return (
    page.hostname.replace(/^\[|\]$/g, "") === challenger.host &&
    port === challenger.port
  )
}
