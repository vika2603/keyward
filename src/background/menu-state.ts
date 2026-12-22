import { generatePassword, samePasswordOptions } from "@/lib/generator"
import type { PasskeyOption } from "@/lib/passkeys/types"
import { isValidRpId } from "@/lib/passkeys/webauthn"
import {
  passwordProfileFor,
  suggestedSiteOptions,
} from "@/lib/password-profile"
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
import { canSavePasswordRule, registrationPreview } from "./signup"

type MenuState = BackgroundApi["menu.state"]["result"]

/** Reuse a preview only while the origin and effective options match. A filled
 * password must still be offered in the confirmation field after a settings change. */
export async function menuSuggestion(
  session: MenuSession,
  page: URL,
  regenerate = false,
) {
  const site = siteDomainOf(page.hostname)
  const [profile, cached] = await Promise.all([
    passwordProfileFor(page.hostname, session.fieldRules),
    recallGenerated(session.tabId, site),
  ])
  const { options, limits, source } = profile
  const preview = cached?.preview
  const fieldRules = session.fieldRules?.rules ?? null
  const sameRule =
    preview &&
    preview.fieldRules === fieldRules &&
    ((preview.hasSiteRule === !!source &&
      samePasswordOptions(preview.options, options)) ||
      (source &&
        preview.offeredRule &&
        samePasswordOptions(preview.offeredRule, options)))
  const samePage = cached?.pageKey === pageKeyOf(page)
  const length = [...(cached?.password ?? "")].length
  const fitsField =
    length >= (limits?.minLength ?? 0) &&
    length <= (limits?.maxLength ?? Infinity)
  // A cleared or reloaded form starts over even on the same tab and URL.
  // Keep unfilled previews stable across focus changes and never reveal a used password.
  const reuse =
    !regenerate &&
    samePage &&
    (cached.filled
      ? session.fieldRules?.passwordState !== "empty"
      : sameRule && fitsField)
  const suggestion = reuse ? cached.password : generatePassword(options, limits)
  const unfilledPreview = !(reuse && cached.filled)
  const field = session.fieldRules
  const complete = field?.passwordState === "filled"
  // A replacement only becomes the confirmation password when the user actually fills it.
  const temporaryReplacement =
    regenerate && samePage && cached.filled && field?.passwordState !== "empty"
  const hasRequirements =
    field && (field.hints || field.minLength || field.maxLength || field.rules)
  const offeredRule =
    unfilledPreview &&
    !temporaryReplacement &&
    hasRequirements &&
    canSavePasswordRule(session, page)
      ? suggestedSiteOptions(profile)
      : null
  if (!reuse && !temporaryReplacement)
    await rememberGenerated(session.tabId, site, page, suggestion, false, {
      options,
      hasSiteRule: !!source,
      offeredRule,
      fieldRules,
    })
  const suggestionPage = pageKeyOf(page)
  if (
    session.suggestion !== suggestion ||
    session.suggestionPage !== suggestionPage
  )
    await menuSessions.set({ ...session, suggestion, suggestionPage })

  return {
    suggestion,
    sitePassword: !!source,
    unfilledPreview,
    regenerateOnly: complete && !unfilledPreview,
    rememberRule: offeredRule
      ? { length: offeredRule.length, symbols: offeredRule.symbols }
      : undefined,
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

/** What the in-page menu lists for its field on `page`: logins or codes, and what it offers besides. */
export async function menuState(
  providers: Providers,
  bitwarden: BitwardenProvider | undefined,
  session: MenuSession,
  page: URL,
  part?: BackgroundApi["menu.state"]["payload"]["part"],
): Promise<MenuState> {
  const kind = session.kind ?? "login"
  if (session.signupField) {
    const { suggestion, emailAction, forwarding } = await registrationPreview(
      session,
      page,
    )
    const current = await menuSessions.get(session.tabId)
    if (current?.token === session.token)
      await menuSessions.set({
        ...session,
        usernamePreview: suggestion,
        forwarding,
        suggestionPage: pageKeyOf(page),
      })
    return {
      host: page.hostname,
      kind,
      vaults: [],
      signupField: session.signupField,
      emailAction,
      suggestion,
      unfilledPreview: !!suggestion,
    }
  }
  const suggest = kind === "login" && session.newPassword && part !== "accounts"
  // A new password is local. Never put a native vault lookup on its critical path.
  const localOnly = suggest && (part === "initial" || part === "suggestion")
  const topPage = session.frameId === 0 ? page : frameUrl(session.tabId, 0)
  const [top, suggestion, recent, vaults, passkeys] = await Promise.all([
    topPage,
    suggest ? menuSuggestion(session, page) : undefined,
    localOnly ? null : recallSignIn(session.tabId, siteDomainOf(page.hostname)),
    localOnly ? [] : accounts(),
    localOnly || kind !== "login" ? [] : menuPasskeys(bitwarden, session, page),
  ])
  const embeddedInHost =
    top &&
    session.frameId !== 0 &&
    siteDomainOf(top.hostname) !== siteDomainOf(page.hostname)
      ? page.hostname
      : undefined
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

  async function accounts() {
    // Details open against the active tab. Don't offer another origin's records there.
    if (
      session.newPassword &&
      session.frameId !== 0 &&
      (await topPage)?.origin !== page.origin
    ) {
      const frameVaults = await providers.vaultsForPage(page)
      return frameVaults.map((vault) => ({ ...vault, logins: [] }))
    }
    if (kind === "login") return providers.loginsForPage(page)
    return providers.codeLoginsForPage(page, {
      tabId: session.tabId,
      frameId: session.frameId,
    })
  }
}
