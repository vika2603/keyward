import { storage } from "wxt/utils/storage"
import { vaultsToOffer } from "@/lib/offered-vaults"
import { VaultError } from "@/lib/providers/types"
import { getSettings, siteSettingsFor } from "@/lib/settings"
import type { HttpAuthView } from "./api"
import { webPage } from "./page"
import { PopupPromptGate, type PopupPromptLifecycle } from "./popup-prompt"
import type { Providers } from "./providers"
import { isPaused } from "./site-pause"
import { VaultSteps } from "./vault-step"

/**
 * The schemes answered with a login. NTLM and Negotiate sign in with the computer's own account
 * over several messages, which a login from a vault is not meant for.
 */
const ANSWERED_SCHEMES = new Set(["basic", "digest"])

/**
 * The page last left to the browser's own dialog. The browser reloads it once that dialog is
 * cancelled or answered, which asks for a login again; that page keeps going to the browser until
 * its tab loads another address.
 */
const leftToBrowserItem = storage.defineItem<{ tabId: number; url: string }>(
  "session:httpAuth.leftToBrowser",
)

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
type AuthAnswer = {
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

/** What the browser reports of a request that finished. */
export interface FinishedRequest {
  requestId: string
  tabId: number
  url: string
  type: string
  statusCode: number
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
    const left = await leftToBrowserItem.getValue()
    if (left?.tabId === challenge.tabId && left.url === challenge.url) return {}
    if (
      this.gate.busy ||
      challenge.isProxy ||
      !ANSWERED_SCHEMES.has(challenge.scheme.toLowerCase())
    )
      return {}
    const page = webPage(challenge.url)
    if (!page || !isChallenger(page, challenge.challenger)) return {}
    const site = siteSettingsFor(await getSettings(), page.hostname)
    if (
      !site.enabled ||
      !site.httpAuth ||
      (await isPaused(challenge.tabId, page.hostname))
    )
      return {}
    const answer = await this.gate.ask({
      requestId: challenge.requestId,
      tabId: challenge.tabId,
      page,
      refusedUsername: refused?.username ?? null,
    })
    if (!answer.authCredentials)
      await leftToBrowserItem.setValue({
        tabId: challenge.tabId,
        url: challenge.url,
      })
    return answer
  }

  /** A request finished; a typed login it carried was accepted unless the site refused it. */
  completed(request: FinishedRequest): void {
    if (request.type === "main_frame")
      void askAgainAfter(request).catch(() => {})
    const typed = this.typed
    if (typed?.requestId !== request.requestId) return
    this.typed = null
    if (request.statusCode === 401) return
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

  /** The popup that lists the site's logins opened; returns what to call once it closes. */
  showing(): () => void {
    return this.gate.showing()
  }

  /** The site that waits for a login and its logins in each vault; null once it stopped waiting. */
  async view(parentId?: number): Promise<HttpAuthView | null> {
    const pending = this.gate.current
    if (!pending) return null
    return {
      requestId: pending.requestId,
      host: pending.page.host,
      encrypted: pending.page.protocol === "https:",
      vaults: vaultsToOffer(
        await this.providers.loginsForPage(
          pending.page,
          { withoutCodes: true },
          parentId,
        ),
      ),
      refusedUsername: pending.refusedUsername,
    }
  }

  /** Signs in with a login that the vault keeps for the waiting site. */
  async answer(
    requestId: string,
    vaultId: string,
    loginId: string,
    parentId?: number,
  ): Promise<void> {
    await this.gate.answer(async (pending) => {
      requireShown(pending, requestId)
      const vaults = await this.providers.vaultsForPage(pending.page)
      if (!vaults.some((vault) => vault.id === vaultId))
        throw new VaultError(
          "The vault does not serve this site",
          "unknownVault",
        )
      const credential = await new VaultSteps(
        this.providers.providerOf(vaultId),
        vaultId,
        parentId,
      ).readCredential(loginId, pending.page)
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
  async answerTyped(
    requestId: string,
    username: string,
    password: string,
  ): Promise<void> {
    await this.gate.answer(async (pending) => {
      requireShown(pending, requestId)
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
}

/** Asks in the popup again from the time the tab left to the browser's dialog loads another address. */
async function askAgainAfter({ tabId, url }: FinishedRequest): Promise<void> {
  const left = await leftToBrowserItem.getValue()
  if (left?.tabId === tabId && left.url !== url)
    await leftToBrowserItem.removeValue()
}

/**
 * Refuses an answer from a popup that showed another request than the waiting one, such as a
 * window left open from an earlier site, so a login goes only to the site it was given for.
 */
function requireShown(pending: PendingAuth, requestId: string): void {
  if (pending.requestId !== requestId)
    throw new VaultError("The site stopped asking", "pageChanged")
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
