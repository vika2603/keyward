import { generatePassword } from "@/lib/generator"
import type { PasskeyOption } from "@/lib/passkeys/types"
import { isValidRpId } from "@/lib/passkeys/webauthn"
import { passwordLimitsFor } from "@/lib/password-rules"
import type { BitwardenProvider } from "@/lib/providers/bitwarden/bitwarden-provider"
import { passwordOptionsFor } from "@/lib/settings"
import { siteDomainOf } from "@/lib/site"
import type { BackgroundApi } from "./api"
import { type MenuSession, menuSessions } from "./overlays"
import { frameUrl } from "./page"
import { type Providers, siteVaults } from "./providers"
import { recallGenerated, rememberGenerated } from "./recent-generated"
import { markRecent, recallSignIn } from "./recent-usernames"

type MenuState = BackgroundApi["menu.state"]["result"]

/** A strong password within what the menu's field and the page's site allow. */
async function generatedPasswordFor(
  session: MenuSession,
  page: URL,
): Promise<string> {
  return generatePassword(
    await passwordOptionsFor(page.hostname),
    passwordLimitsFor(page.hostname, session.fieldRules ?? null),
  )
}

/**
 * The password the menu offers for a new-password field. The tab keeps the one it generated for
 * the site, so the confirm field's menu offers the same password as the first.
 */
async function menuSuggestion(
  session: MenuSession,
  page: URL,
): Promise<string | undefined> {
  if (!session.newPassword || session.suggestion) return session.suggestion
  const site = siteDomainOf(page.hostname)
  const cached = await recallGenerated(session.tabId, site)
  const suggestion =
    cached?.password ?? (await generatedPasswordFor(session, page))
  if (!cached)
    await rememberGenerated(session.tabId, site, page, suggestion, false)
  await menuSessions.set({ ...session, suggestion })
  return suggestion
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
): Promise<MenuState> {
  const kind = session.kind ?? "login"
  const embeddedInHost = await embeddingHost(session, page)
  // The account this tab used on the site moments ago comes first: the password step of a
  // two-step login, or the code step after a password.
  const recent = await recallSignIn(session.tabId, siteDomainOf(page.hostname))
  const shared = {
    host: page.hostname,
    kind,
    ...(embeddedInHost ? { embeddedInHost } : {}),
  }
  if (kind !== "login") {
    const vaults = await providers.codeLoginsForPage(page, {
      tabId: session.tabId,
      frameId: session.frameId,
    })
    return { ...shared, vaults: markRecent(vaults, recent) }
  }
  const suggestion = await menuSuggestion(session, page)
  const passkeys = await menuPasskeys(bitwarden, session, page)
  return {
    ...shared,
    vaults: markRecent(await providers.loginsForPage(page), recent),
    ...(suggestion ? { suggestion } : {}),
    ...(session.passkey ? { passkey: true } : {}),
    ...(passkeys.length ? { passkeys } : {}),
  }
}

/** Generates a new password for the menu's field, which the menu and the tab then offer. */
export async function regenerateSuggestion(
  session: MenuSession,
  page: URL,
): Promise<string> {
  const suggestion = await generatedPasswordFor(session, page)
  await rememberGenerated(
    session.tabId,
    siteDomainOf(page.hostname),
    page,
    suggestion,
    false,
  )
  await menuSessions.set({ ...session, suggestion })
  return suggestion
}
