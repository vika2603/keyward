import { diagnostics } from "@/lib/diagnostics"
import { isForwardingService } from "@/lib/email-forwarding"
import { generatePassword } from "@/lib/generator"
import { resolveLanguage } from "@/lib/i18n/language"
import { passwordProfileFor } from "@/lib/password-profile"
import { fieldRulesFrom } from "@/lib/password-rules"
import {
  type Credential,
  type OneTimeCode,
  VaultError,
} from "@/lib/providers/types"
import { disabledFieldFixes, rolesFor } from "@/lib/saved-fields"
import { getSettings, type Settings, siteSettingsFor } from "@/lib/settings"
import { siteDomainOf } from "@/lib/site"
import { hasFieldFix, matchingFixes } from "@/lib/site-fixes"
import type {
  ContentConfig,
  ContentMessage,
  ContentMethod,
  ContentReply,
} from "./api"
import { rememberFill } from "./filled-logins"
import { forwardedEmail } from "./forwarding"
import { addHistory } from "./history"
import { loginHintConfig } from "./login-method"
import type { MenuSession } from "./overlays"
import {
  type FrameDocument,
  frameDocument,
  frameUrl,
  sendToDocument,
  sendToFrame,
} from "./page"
import { activeChange } from "./password-change"
import { type Providers, vaultsAllowed } from "./providers"
import { recordFill } from "./recent-fills"
import { pageKeyOf, rememberGenerated } from "./recent-generated"
import { rememberUsername } from "./recent-usernames"
import { rememberRegistration } from "./registration-draft"
import { registrationPreview, rememberAlias } from "./signup"
import { isPaused } from "./site-pause"
import { recordSiteUse } from "./site-pins"
import { panelButtonState } from "./toolbar-mode"
import { vaultStep } from "./vault-step"

/**
 * Whether a frame may show the field icon and receive logins, given its URL and the settings. A
 * frame is off where Keyward is off for its own site or for the page that embeds it. A frame of
 * the page's own site counts as the page, as a sign-in form on another of its subdomains does;
 * whether a frame of another site does is up to the page's site rules. Logins are matched to the
 * frame's own address either way.
 */
async function frameAllowed(
  tabId: number,
  frameId: number,
  page: URL,
  settings: Settings,
  parentId?: number,
): Promise<boolean> {
  const trace = diagnostics.context(parentId, page.hostname)
  if (!siteSettingsFor(settings, page.hostname).enabled) {
    trace?.log("frame.siteDisabled")
    return false
  }
  if (await isPaused(tabId, page.hostname, frameId)) {
    trace?.log("frame.paused")
    return false
  }
  if (frameId === 0) return true
  const top = await frameUrl(tabId, 0)
  if (top === null) {
    if (!settings.crossSiteFrames) trace?.log("frame.topMissing")
    return settings.crossSiteFrames
  }
  const topSite = siteSettingsFor(settings, top.hostname)
  if (!topSite.enabled) {
    trace?.log("frame.topDisabled")
    return false
  }
  if (siteDomainOf(top.hostname) === siteDomainOf(page.hostname)) return true
  if (!topSite.crossSiteFrames) trace?.log("frame.crossSite")
  return topSite.crossSiteFrames
}

/** The frame's page, when the frame may show the field icon and receive logins; null otherwise. */
async function allowedPage(
  tabId: number,
  frameId: number,
  settings: Settings,
  parentId?: number,
): Promise<URL | null> {
  const page = await frameUrl(tabId, frameId)
  if (!page) diagnostics.log("frame.unavailable", { parentId })
  if (!page || !(await frameAllowed(tabId, frameId, page, settings, parentId)))
    return null
  return page
}

/** The frame's document, whose page must be one Keyward may fill; the error says why it may not. */
async function requireFillableDocument(
  tabId: number,
  frameId: number,
  settings: Settings,
  parentId?: number,
): Promise<FrameDocument> {
  const target = await frameDocument(tabId, frameId)
  if (!target) throw new VaultError("The frame is not a web page", "notWebPage")
  if (!(await frameAllowed(tabId, frameId, target.page, settings, parentId)))
    throw new VaultError("Filling is turned off for this frame", "fillDisabled")
  return target
}

/**
 * How the content script in a frame works: inactive unless the frame's page may be filled and the
 * site's rule allows a configured vault; otherwise with the site's menu trigger, QR code scanning
 * while a ready vault takes authenticator keys, and the passkey settings.
 */
export async function contentConfig(
  providers: Providers,
  tabId: number,
  frameId: number,
  windowId?: number,
  parentId?: number,
): Promise<ContentConfig> {
  const settings = await getSettings()
  const off: ContentConfig = {
    active: false,
    scanCodes: false,
    menuTrigger: settings.menuTrigger,
    takeOverPasskeys: false,
    bitwardenPasskeys: false,
    theme: settings.theme,
    language: resolveLanguage(settings.language),
  }
  const page = await allowedPage(tabId, frameId, settings, parentId)
  if (!page) return off
  // The panel remains useful for setup even when no vault is active.
  if (frameId === 0 && windowId !== undefined && settings.panelButtonEnabled) {
    const state = await panelButtonState(windowId)
    if (state)
      off.panelButton = { ...state, offset: settings.panelButtonOffset }
  }
  const site = siteSettingsFor(settings, page.hostname)
  const [available, fieldRoles, hint, disabled] = await Promise.all([
    providers.vaults(),
    rolesFor(page.origin),
    frameId === 0 ? loginHintConfig(page.origin) : {},
    matchingFixes(page.hostname).some(hasFieldFix)
      ? disabledFieldFixes.getValue()
      : null,
  ])
  const vaults = vaultsAllowed(available, site.vaults)
  if (!vaults.length) {
    diagnostics.log("frame.noVault", {
      parentId,
      host: page.hostname,
      configured: available.length,
      excluded: available.length,
    })
    return off
  }
  if (site.menuTrigger === "off")
    diagnostics.log("frame.menuOff", { parentId, host: page.hostname })
  const scanCodes = vaults.some(
    (vault) =>
      vault.status === "ready" &&
      Boolean(providers.providerOf(vault.id).codeSetup?.(vault.id, page)),
  )
  const { menuTrigger } = site
  // A passkey request kept for the menu would wait for a menu that never opens.
  const takeOverPasskeys = menuTrigger !== "off" && site.takeOverPasskeys
  const bitwardenPasskeys =
    site.takeOverPasskeys &&
    vaults.some((vault) => providers.providerOf(vault.id).traits.keepsPasskeys)
  return {
    ...off,
    ...hint,
    ...(fieldRoles.length ? { fieldRoles } : {}),
    ...(disabled?.includes(page.hostname) ? { disableFieldFixes: true } : {}),
    active: true,
    menuTrigger,
    scanCodes,
    takeOverPasskeys,
    bitwardenPasskeys,
  }
}

/** The frame's document, once it is known that the frame may be filled from the vault. */
async function fillableDocument(
  providers: Providers,
  tabId: number,
  frameId: number,
  vaultId: string,
  parentId?: number,
): Promise<{ target: FrameDocument; settings: Settings }> {
  const settings = await getSettings()
  const target = await requireFillableDocument(
    tabId,
    frameId,
    settings,
    parentId,
  )
  if (
    !(await providers.vaultsForPage(target.page)).some(
      (vault) => vault.id === vaultId,
    )
  ) {
    diagnostics.log("fill.vaultExcluded", {
      parentId,
      host: target.page.hostname,
    })
    throw new VaultError("The vault does not serve this site", "unknownVault")
  }
  if (diagnostics.tracing)
    diagnostics.log("fill.target", {
      parentId,
      host: target.page.hostname,
      isTopFrame: frameId === 0,
      https: target.page.protocol === "https:",
    })
  return { target, settings }
}

/**
 * Sends a secret to the document that was checked, and to no later one: reading the secret can
 * wait for Touch ID, during which the frame may have navigated to another page.
 */
async function sendToChecked<K extends ContentMethod>(
  tabId: number,
  frameId: number,
  target: FrameDocument,
  message: ContentMessage<K>,
  parentId?: number,
): Promise<ContentReply<K>> {
  try {
    const answer = await sendToDocument(
      tabId,
      target.documentId,
      message,
      ...(parentId === undefined ? [] : [parentId]),
    )
    if (answer === false)
      diagnostics.log("fill.declined", { parentId, host: target.page.hostname })
    return answer
  } catch (error) {
    const current = await frameDocument(tabId, frameId)
    if (current?.documentId !== target.documentId) {
      diagnostics.log("fill.navigated", {
        parentId,
        host: target.page.hostname,
      })
      throw new VaultError("The page changed", "pageChanged")
    }
    throw error
  }
}

/**
 * Whether the document says that a login filled into it now would find no password field, as on
 * the first step of a two-step sign-in. A content script that does not answer, as an earlier
 * version's does not, is taken to have one.
 */
async function hasNoPasswordField(
  tabId: number,
  target: FrameDocument,
  parentId?: number,
): Promise<boolean> {
  const fillsPassword = await sendToDocument(
    tabId,
    target.documentId,
    {
      type: "fillsPassword",
    },
    ...(parentId === undefined ? [] : [parentId]),
  ).catch(() => {
    diagnostics.log("fill.probeFailed", {
      parentId,
      host: target.page.hostname,
    })
    return null
  })
  return fillsPassword === false
}

/**
 * Sends a login to one frame. The vault must serve the frame's site and the provider checks that
 * the login matches the frame's URL; the login goes only to the document checked here, and its
 * content script fills only if its origin is still the one checked.
 *
 * A provider that asks the user before it gives a password, as Passwords does with Touch ID, has
 * the user name filled first, which closes the menu, and is asked for the password only where the
 * document has a field for one. A prompt the user dismisses then leaves nothing waiting, and a
 * form with only a user name field asks nothing.
 */
export async function fillLogin(
  providers: Providers,
  tabId: number,
  frameId: number,
  vaultId: string,
  loginId: string,
  options?: {
    allowInsecureHttp?: boolean
    cycling?: boolean
    parentId?: number
  },
): Promise<boolean> {
  const parentId = options?.parentId
  const { target, settings } = await fillableDocument(
    providers,
    tabId,
    frameId,
    vaultId,
    parentId,
  )
  const { page } = target
  const trace = diagnostics.context(parentId, page.hostname)
  const provider = providers.providerOf(vaultId)
  const site = siteDomainOf(page.hostname)
  const send = (login: Credential, submit: boolean) =>
    sendToChecked(
      tabId,
      frameId,
      target,
      {
        type: "fill",
        ...(diagnostics.enabled && { diagnose: true }),
        origin: page.origin,
        username: login.username,
        password: login.password,
        fields: login.fields ?? [],
        autoSubmit: submit,
      },
      parentId,
    )
  // A step that follows, such as a password or a one-time code page, offers this login first.
  const rememberSignIn = (username: string) =>
    rememberUsername(tabId, site, username, { vaultId, loginId })

  let credential: Credential | null = null
  const readUsername = provider.username?.bind(provider)
  if (readUsername) {
    const usernameOnly: Credential = {
      username: await vaultStep(
        "vault.readUsername",
        provider,
        parentId,
        (...lookup) => readUsername(vaultId, loginId, page, ...lookup),
      ),
      password: "",
    }
    if (await hasNoPasswordField(tabId, target, parentId)) {
      trace?.log("fill.usernameOnly")
      credential = usernameOnly
    } else {
      trace?.log("fill.usernameFirst")
      await send(usernameOnly, false)
      if (usernameOnly.username) await rememberSignIn(usernameOnly.username)
    }
  }
  credential ??= await vaultStep(
    "vault.readCredential",
    provider,
    parentId,
    (...lookup) => provider.credential(vaultId, loginId, page, ...lookup),
  )
  checkTransport(page, credential, options?.allowInsecureHttp, parentId)
  const submitEnabled =
    !options?.cycling && siteSettingsFor(settings, page.hostname).autoSubmit
  const changing = submitEnabled && !!(await activeChange(tabId, page))
  if (changing) trace?.log("fill.changeActive")
  const autoSubmit = submitEnabled && !changing
  trace?.log("fill.deliver", {
    autoSubmit,
    fieldCount: credential.fields?.length ?? 0,
  })
  const sent = await send(credential, autoSubmit)
  if (sent === false || (sent && typeof sent === "object" && !sent.filled))
    return false
  if (credential.username || credential.password)
    await rememberLogin(tabId, page, vaultId, loginId, credential)
  return true
}

/** Both fill paths keep the same account for the next step and for optional history. */
async function rememberLogin(
  tabId: number,
  page: URL,
  vaultId: string,
  loginId: string,
  { username, password }: Credential,
) {
  const site = siteDomainOf(page.hostname)
  await Promise.all([
    password && rememberFill(tabId, site, vaultId, loginId, password),
    rememberUsername(tabId, site, username, { vaultId, loginId }),
    recordSiteUse(page.hostname, vaultId, loginId).catch(() => {}),
    recordFill({ host: page.hostname, vaultId, loginId, username }).catch(
      () => {},
    ),
  ])
}

function checkTransport(
  page: URL,
  credential: Credential,
  allowInsecureHttp = false,
  parentId?: number,
) {
  if (
    page.protocol === "http:" &&
    credential.hasHttpsUri &&
    credential.password &&
    !allowInsecureHttp
  ) {
    diagnostics.log("fill.insecure", { parentId, host: page.hostname })
    throw new VaultError(
      "This login is saved for HTTPS, but the page uses HTTP",
      "insecureHttp",
    )
  }
}

/** Wait only for a known, imminent rollover. Re-read through the provider so locks still apply. */
export async function freshCode(read: () => Promise<OneTimeCode>) {
  const current = await read()
  if (current.expiresAt === undefined) return current
  const remaining = current.expiresAt - Date.now()
  if (remaining > 3000) return current
  if (remaining > 0)
    await new Promise((resolve) => setTimeout(resolve, remaining + 60))
  const next = await read()
  if (next.expiresAt !== undefined && next.expiresAt <= Date.now())
    throw new VaultError("Expired code", "invalidInput")
  return next
}

/** A native single-field action never fills siblings or submits a form. */
export async function fillOneField(
  providers: Providers,
  tabId: number,
  frameId: number,
  vaultId: string,
  loginId: string,
) {
  const { target } = await fillableDocument(providers, tabId, frameId, vaultId)
  const { page } = target
  const origin = page.origin
  const field = await sendToChecked(tabId, frameId, target, {
    type: "inspectField",
    origin,
  })
  const trace = diagnostics.context(undefined, page.hostname)
  if (!field) return trace?.log("fill.noTarget")
  const { kind, token } = field
  const provider = providers.providerOf(vaultId)
  let value: string
  let username = ""
  if (kind === "code") {
    value = (
      await freshCode(() =>
        vaultStep("vault.readCode", provider, undefined, (...lookup) =>
          provider.oneTimeCode(
            vaultId,
            loginId,
            page,
            { tabId, frameId },
            ...lookup,
          ),
        ),
      )
    ).code
  } else if (kind === "username") {
    const match = (
      await provider.logins(vaultId, page, {
        passive: true,
        withoutCodes: true,
      })
    ).find((login) => login.id === loginId)
    if (!match) return trace?.log("fill.noMatch")
    username = match.username
    value = username
  } else if (kind === "password") {
    const credential = await vaultStep(
      "vault.readCredential",
      provider,
      undefined,
      (...lookup) => provider.credential(vaultId, loginId, page, ...lookup),
    )
    checkTransport(page, credential)
    username = credential.username
    value = credential.password
  } else return
  if (!value) return trace?.log("fill.empty", { kind })
  if (await isPaused(tabId, page.hostname, frameId))
    return trace?.log("fill.paused")
  const filled = await sendToChecked(tabId, frameId, target, {
    type: "fillField",
    origin,
    token,
    kind,
    value,
  })
  if (!filled || kind === "code") return
  await rememberLogin(tabId, page, vaultId, loginId, {
    username,
    password: kind === "password" ? value : "",
  })
}

/** Sends a login's current one-time code to one frame, with the same checks as `fillLogin`. */
export async function fillCode(
  providers: Providers,
  tabId: number,
  frameId: number,
  vaultId: string,
  loginId: string,
  token?: string,
  parentId?: number,
): Promise<void> {
  const { target } = await fillableDocument(
    providers,
    tabId,
    frameId,
    vaultId,
    parentId,
  )
  const provider = providers.providerOf(vaultId)
  const { code } = await freshCode(() =>
    vaultStep("vault.readCode", provider, parentId, (...lookup) =>
      provider.oneTimeCode(
        vaultId,
        loginId,
        target.page,
        { tabId, frameId },
        ...lookup,
      ),
    ),
  )
  if (await isPaused(tabId, target.page.hostname, frameId))
    return diagnostics.log("fill.paused", {
      parentId,
      host: target.page.hostname,
    })
  await sendToChecked(
    tabId,
    frameId,
    target,
    {
      type: "fillCode",
      ...(token ? { token } : {}),
      origin: target.page.origin,
      code,
    },
    parentId,
  )
}

export async function fillRegistrationField(
  session: MenuSession,
  preview: unknown,
  service: unknown,
  { restored, parentId }: { restored?: string; parentId?: number },
) {
  const { tabId, frameId, token, signupField: field, alias: selected } = session
  const changed = () => new VaultError("Registration changed", "pageChanged")
  const target = await requireFillableDocument(
    tabId,
    frameId,
    await getSettings(),
    parentId,
  )
  if (!field || pageKeyOf(target.page) !== session.suggestionPage)
    throw changed()
  const send = (candidate?: string) =>
    sendToChecked(
      tabId,
      frameId,
      target,
      {
        type: "fillRegistrationField",
        origin: target.page.origin,
        token,
        field,
        value: candidate,
      },
      parentId,
    )
  if (restored) {
    if (!(await send(restored))) throw changed()
    return
  }
  let value = session.usernamePreview
  if (isForwardingService(selected)) {
    if (field !== "email" || service !== selected || !(await send()))
      throw changed()
    await registrationPreview(session, target.page, selected)
    value = await forwardedEmail(selected, target.page.hostname, parentId)
  } else if (!value || preview !== value || service !== undefined)
    throw changed()
  if (!value || !(await send(value))) throw changed()
  await rememberRegistration(tabId, target.page, field, value)
  if (field === "email" && selected)
    await rememberAlias(target.page.hostname, selected)
  if (!isForwardingService(selected))
    await addHistory(value, target.page.hostname, "username")
}

/**
 * Sends a generated password to the frame's new-password fields. It goes into the generator's
 * history first, so it is not lost if the page keeps it but the login is never saved. Resolves to
 * whether the frame found a field for it.
 */
export async function fillNewPassword(
  tabId: number,
  frameId: number,
  password: string,
  expectedPage?: string,
  token?: string,
  parentId?: number,
): Promise<boolean> {
  const target = await requireFillableDocument(
    tabId,
    frameId,
    await getSettings(),
    parentId,
  )
  if (expectedPage && pageKeyOf(target.page) !== expectedPage)
    throw new VaultError("Page changed", "pageChanged")
  await addHistory(password, target.page.hostname)
  const filled = await sendToChecked(
    tabId,
    frameId,
    target,
    {
      type: "fillNew",
      ...(token ? { token } : {}),
      origin: target.page.origin,
      password,
    },
    parentId,
  )
  if (filled === true) {
    if (frameId === 0)
      await rememberRegistration(tabId, target.page, "password", password)
    await rememberGenerated(
      tabId,
      siteDomainOf(target.page.hostname),
      target.page,
      password,
      true,
    )
  }
  return filled === true
}

/**
 * A generated password for the frame's new-password fields: the page's password options within
 * what the fields and the site allow, as the frame's content script reads the fields' rules.
 */
export async function passwordForFrame(
  tabId: number,
  frameId: number,
): Promise<string> {
  const page = await frameUrl(tabId, frameId)
  const rules = await sendToFrame(tabId, frameId, {
    type: "newPasswordRules",
  }).catch(() => null)
  const { options, limits } = await passwordProfileFor(
    page?.hostname ?? null,
    fieldRulesFrom(rules),
  )
  return generatePassword(options, limits)
}

/**
 * Whether code fields of the frame get the icon: when a ready vault offers codes for the page,
 * or when no vault is ready yet, so the menu can offer pairing and unlocking.
 */
export async function hasCodes(
  providers: Providers,
  tabId: number,
  frameId: number,
): Promise<boolean> {
  const page = await allowedPage(tabId, frameId, await getSettings())
  if (!page) return false
  const views = await providers.codeLoginsForPage(page, { tabId, frameId })
  if (!views.some((view) => view.status === "ready")) return views.length > 0
  return views.some((view) => view.logins.length > 0)
}
