import { generatePassword, samePasswordOptions } from "@/lib/generator"
import type { PasskeyOption } from "@/lib/passkeys/types"
import { isValidRpId } from "@/lib/passkeys/webauthn"
import { passwordProfileFor } from "@/lib/password-profile"
import type { BitwardenProvider } from "@/lib/providers/bitwarden/bitwarden-provider"
import { siteDomainOf } from "@/lib/site"
import type { BackgroundApi } from "./api"
import { type MenuSession, menuSessions } from "./overlays"
import { frameUrl } from "./page"
import { type Providers, siteVaults } from "./providers"
import {
  pageKeyOf,
  recallGenerated,
  rememberGenerated,
} from "./recent-generated"
import { markRecent, recallSignIn } from "./recent-usernames"

type MenuState = BackgroundApi["menu.state"]["result"]

/** Reuse a preview only while the origin and effective options match. A filled
 * password must still be offered in the confirmation field after a settings change. */
export async function menuSuggestion(
  session: MenuSession,
  page: URL,
  regenerate = false,
) {
  const site = siteDomainOf(page.hostname)
  const [{ options, limits, source }, cached] = await Promise.all([
    passwordProfileFor(page.hostname, session.fieldRules),
    regenerate ? null : recallGenerated(session.tabId, site),
  ])
  const preview = cached?.preview
  const fieldRules = session.fieldRules?.rules ?? null
  const sameRule =
    preview &&
    preview.hasSiteRule === !!source &&
    preview.fieldRules === fieldRules &&
    samePasswordOptions(preview.options, options)
  const samePage = cached?.pageKey === pageKeyOf(page)
  const length = [...(cached?.password ?? "")].length
  const fitsField =
    length >= (limits?.minLength ?? 0) &&
    length <= (limits?.maxLength ?? Infinity)
  const reuse = samePage && (cached.filled || (sameRule && fitsField))
  const suggestion = reuse ? cached.password : generatePassword(options, limits)
  if (!reuse)
    await rememberGenerated(session.tabId, site, page, suggestion, false, {
      options,
      hasSiteRule: !!source,
      fieldRules,
    })
  if (session.suggestion !== suggestion)
    await menuSessions.set({ ...session, suggestion })
  return {
    suggestion,
    sitePassword: !!source,
    unfilledPreview: !(reuse && cached.filled),
  }
}

/** The Bitwarden passkeys for the sign-in the page holds; none when it holds none or names another site. */
async function menuPasskeys(
  bitwarden: BitwardenProvider | undefined,
  session: MenuSession,
  page: URL,
): Promise<PasskeyOption[]> {
  const request = session.passkeyRequest
  if (!session.passkey || !request || !bitwarden) return []
  const rpId = (request.rpId || page.hostname).toLowerCase()
  if (!isValidRpId(rpId, page.origin)) return []
  const found = await bitwarden.passkeysForRp(
    rpId,
    request.allowCredentials,
    await siteVaults(await bitwarden.vaults(), page),
  )
  return found.passkeys
}

/** The host of a frame that another site embeds, which the menu names; undefined for a frame of the page's own site. */
async function embeddingHost(
  session: MenuSession,
  page: URL,
): Promise<string | undefined> {
  if (session.frameId === 0) return undefined
  const top = await frameUrl(session.tabId, 0)
  const isOtherSite =
    top !== null && siteDomainOf(top.hostname) !== siteDomainOf(page.hostname)
  return isOtherSite ? page.hostname : undefined
}

/** What the in-page menu lists for its field on `page`: logins or codes, and what it offers besides. */
export async function menuState(
  providers: Providers,
  bitwarden: BitwardenProvider | undefined,
  session: MenuSession,
  page: URL,
  part?: BackgroundApi["menu.state"]["payload"]["part"],
): Promise<MenuState> {
  const kind = session.kind ?? "login"
  const suggest = kind === "login" && session.newPassword && part !== "accounts"
  // A new password is local. Never put a native vault lookup on its critical path.
  const localOnly = suggest && (part === "initial" || part === "suggestion")
  const [embeddedInHost, suggestion, recent, vaults, passkeys] =
    await Promise.all([
      embeddingHost(session, page),
      suggest ? menuSuggestion(session, page) : undefined,
      localOnly
        ? null
        : recallSignIn(session.tabId, siteDomainOf(page.hostname)),
      localOnly ? [] : accounts(),
      localOnly || kind !== "login"
        ? []
        : menuPasskeys(bitwarden, session, page),
    ])
  return {
    host: page.hostname,
    kind,
    ...(embeddedInHost ? { embeddedInHost } : {}),
    vaults: markRecent(vaults, recent),
    ...suggestion,
    ...(localOnly && part === "initial" ? { pendingAccounts: true } : {}),
    ...(!localOnly && session.passkey ? { passkey: true } : {}),
    ...(passkeys.length ? { passkeys } : {}),
  }

  function accounts() {
    if (kind === "login") return providers.loginsForPage(page)
    return providers.codeLoginsForPage(page, {
      tabId: session.tabId,
      frameId: session.frameId,
    })
  }
}
