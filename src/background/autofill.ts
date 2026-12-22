import { storage } from "wxt/utils/storage"
import { isForwardingService } from "@/lib/email-forwarding"
import { generatePassword } from "@/lib/generator"
import { resolveLanguage } from "@/lib/i18n/language"
import { passwordProfileFor } from "@/lib/password-profile"
import { fieldRulesFrom } from "@/lib/password-rules"
import type { OneTimeCode } from "@/lib/providers/types"
import { type Credential, VaultError } from "@/lib/providers/types"
import { disabledFieldFixes, rolesFor } from "@/lib/saved-fields"
import { serialQueue } from "@/lib/serial-queue"
import { getSettings, type Settings, siteSettingsFor } from "@/lib/settings"
import { siteDomainOf } from "@/lib/site"
import { hasFieldFix, matchingFixes } from "@/lib/site-fixes"
import type { ContentConfig, ContentMessage, FieldInfo } from "./api"
import { rememberFill } from "./filled-logins"
import { forwardedEmail } from "./forwarding"
import { addHistory } from "./history"
import type { MenuSession } from "./overlays"
import {
  activeTab,
  type FrameDocument,
  frameDocument,
  frameUrl,
  sendToDocument,
  sendToFrame,
} from "./page"
import { activeChange, changeFirst } from "./password-change"
import { type Providers, vaultsAllowed } from "./providers"
import { recordFill } from "./recent-fills"
import { pageKeyOf, rememberGenerated } from "./recent-generated"
import { markRecent, recallSignIn, rememberUsername } from "./recent-usernames"
import { rememberRegistration } from "./registration-draft"
import { registrationPreview, rememberAlias } from "./signup"
import { isPaused } from "./site-pause"
import { recordSiteUse } from "./site-pins"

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
): Promise<boolean> {
  if (
    !siteSettingsFor(settings, page.hostname).enabled ||
    (await isPaused(tabId, page.hostname, frameId))
  )
    return false
  if (frameId === 0) return true
  const top = await frameUrl(tabId, 0)
  if (top === null) return settings.crossSiteFrames
  const topSite = siteSettingsFor(settings, top.hostname)
  if (!topSite.enabled) return false
  if (siteDomainOf(top.hostname) === siteDomainOf(page.hostname)) return true
  return topSite.crossSiteFrames
}

/** The frame's page, when the frame may show the field icon and receive logins; null otherwise. */
async function allowedPage(
  tabId: number,
  frameId: number,
  settings: Settings,
): Promise<URL | null> {
  const page = await frameUrl(tabId, frameId)
  if (!page || !(await frameAllowed(tabId, frameId, page, settings)))
    return null
  return page
}

/** The frame's document, whose page must be one Keyward may fill; the error says why it may not. */
async function requireFillableDocument(
  tabId: number,
  frameId: number,
  settings: Settings,
): Promise<FrameDocument> {
  const target = await frameDocument(tabId, frameId)
  if (!target) throw new VaultError("The frame is not a web page", "notWebPage")
  if (!(await frameAllowed(tabId, frameId, target.page, settings)))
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
  const page = await allowedPage(tabId, frameId, settings)
  if (!page) return off
  const site = siteSettingsFor(settings, page.hostname)
  const [available, fieldRoles, disabled] = await Promise.all([
    providers.vaults(),
    rolesFor(page.origin),
    matchingFixes(page.hostname).some(hasFieldFix)
      ? disabledFieldFixes.getValue()
      : null,
  ])
  const vaults = vaultsAllowed(available, site.vaults)
  if (!vaults.length) return off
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
): Promise<{ target: FrameDocument; settings: Settings }> {
  const settings = await getSettings()
  const target = await requireFillableDocument(tabId, frameId, settings)
  if (
    !(await providers.vaultsForPage(target.page)).some(
      (vault) => vault.id === vaultId,
    )
  ) {
    throw new VaultError("The vault does not serve this site", "unknownVault")
  }
  return { target, settings }
}

/**
 * Sends a secret to the document that was checked, and to no later one: reading the secret can
 * wait for Touch ID, during which the frame may have navigated to another page.
 */
async function sendToChecked<T>(
  tabId: number,
  frameId: number,
  target: FrameDocument,
  message: ContentMessage,
): Promise<T> {
  try {
    return await sendToDocument<T>(tabId, target.documentId, message)
  } catch (error) {
    const current = await frameDocument(tabId, frameId)
    if (current?.documentId !== target.documentId)
      throw new VaultError("The page changed", "pageChanged")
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
): Promise<boolean> {
  const fillsPassword = await sendToDocument<boolean | null>(
    tabId,
    target.documentId,
    { type: "fillsPassword" },
  ).catch(() => null)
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
  options?: { allowInsecureHttp?: boolean; cycling?: boolean },
): Promise<boolean> {
  const { target, settings } = await fillableDocument(
    providers,
    tabId,
    frameId,
    vaultId,
  )
  const { page } = target
  const provider = providers.providerOf(vaultId)
  const site = siteDomainOf(page.hostname)
  const send = (login: Credential, autoSubmit: boolean) =>
    sendToChecked(tabId, frameId, target, {
      type: "fill",
      origin: page.origin,
      username: login.username,
      password: login.password,
      fields: login.fields ?? [],
      autoSubmit,
    })
  // A step that follows, such as a password or a one-time code page, offers this login first.
  const rememberSignIn = (username: string) =>
    rememberUsername(tabId, site, username, { vaultId, loginId })

  let credential: Credential | null = null
  if (provider.username) {
    const usernameOnly: Credential = {
      username: await provider.username(vaultId, loginId, page),
      password: "",
    }
    if (await hasNoPasswordField(tabId, target)) {
      credential = usernameOnly
    } else {
      await send(usernameOnly, false)
      if (usernameOnly.username) await rememberSignIn(usernameOnly.username)
    }
  }
  credential ??= await provider.credential(vaultId, loginId, page)
  checkTransport(page, credential, options?.allowInsecureHttp)
  const sent = await send(
    credential,
    !options?.cycling &&
      siteSettingsFor(settings, page.hostname).autoSubmit &&
      !(await activeChange(tabId, page)),
  )
  if (sent === false) return false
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
) {
  if (
    page.protocol === "http:" &&
    credential.hasHttpsUri &&
    credential.password &&
    !allowInsecureHttp
  ) {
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
  const field = await sendToChecked<
    { kind: "username" | "password" | "code"; token: string } | false
  >(tabId, frameId, target, { type: "inspectField", origin })
  if (!field) return
  const { kind, token } = field
  const provider = providers.providerOf(vaultId)
  let value: string
  let username = ""
  if (kind === "code") {
    value = (
      await freshCode(() =>
        provider.oneTimeCode(vaultId, loginId, page, { tabId, frameId }),
      )
    ).code
  } else if (kind === "username") {
    const match = (
      await provider.logins(vaultId, page, { passive: true })
    ).find((login) => login.id === loginId)
    if (!match) return
    username = match.username
    value = username
  } else if (kind === "password") {
    const credential = await provider.credential(vaultId, loginId, page)
    checkTransport(page, credential)
    username = credential.username
    value = credential.password
  } else return
  if (!value || (await isPaused(tabId, page.hostname, frameId))) return
  const filled = await sendToChecked<boolean>(tabId, frameId, target, {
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
): Promise<void> {
  const { target } = await fillableDocument(providers, tabId, frameId, vaultId)
  const { code } = await freshCode(() =>
    providers
      .providerOf(vaultId)
      .oneTimeCode(vaultId, loginId, target.page, { tabId, frameId }),
  )
  if (await isPaused(tabId, target.page.hostname, frameId)) return
  await sendToChecked(tabId, frameId, target, {
    type: "fillCode",
    ...(token ? { token } : {}),
    origin: target.page.origin,
    code,
  })
}

export async function fillRegistrationField(
  session: MenuSession,
  preview: unknown,
  service: unknown,
  restored?: string,
) {
  const { tabId, frameId, token, signupField: field, alias: selected } = session
  const changed = () => new VaultError("Registration changed", "pageChanged")
  const target = await requireFillableDocument(
    tabId,
    frameId,
    await getSettings(),
  )
  if (!field || pageKeyOf(target.page) !== session.suggestionPage)
    throw changed()
  const send = (candidate?: string) =>
    sendToChecked<boolean>(tabId, frameId, target, {
      type: "fillRegistrationField",
      origin: target.page.origin,
      token,
      field,
      value: candidate,
    })
  if (restored) {
    if (!(await send(restored))) throw changed()
    return
  }
  let value = session.usernamePreview
  if (isForwardingService(selected)) {
    if (field !== "email" || service !== selected || !(await send()))
      throw changed()
    await registrationPreview(session, target.page, selected)
    value = await forwardedEmail(selected, target.page.hostname)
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
): Promise<boolean> {
  const target = await requireFillableDocument(
    tabId,
    frameId,
    await getSettings(),
  )
  if (expectedPage && pageKeyOf(target.page) !== expectedPage)
    throw new VaultError("Page changed", "pageChanged")
  await addHistory(password, target.page.hostname)
  const filled = await sendToChecked<boolean | null>(tabId, frameId, target, {
    type: "fillNew",
    ...(token ? { token } : {}),
    origin: target.page.origin,
    password,
  })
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
  const rules = await sendToFrame<unknown>(tabId, frameId, {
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

/** The fill shortcut's last press, so the next press on the same page fills the next login. */
const fillCycleItem = storage.defineItem<FillCycle>("session:autofill.cycle")
/**
 * Presses further apart than this start again from the first login, so coming back to a login
 * page later does not pick up where an earlier visit left off. Keyward's choice.
 */
const FILL_CYCLE_MS = 30_000

interface FillCycle {
  tabId: number
  /** A different document or a transition to the password step starts a fresh cycle. */
  page: string
  /** The logins in the order the first press found them, as keys from `cycleKeyOf`. */
  order: string[]
  /** The position in `order` of the login filled last. */
  index: number
  at: number
}

function cycleKeyOf(vaultId: string, loginId: string): string {
  return JSON.stringify([vaultId, loginId])
}

/** Reserve in order, without making another tab wait for a system authentication dialog. */
const cycleTurn = serialQueue()
let latestTurn = 0

/** Undo a failed reservation only if no newer shortcut press has taken its place. */
function restoreCycle(turn: number, previous: FillCycle | null): Promise<void> {
  return cycleTurn(async () => {
    if (turn !== latestTurn) return
    if (previous) await fillCycleItem.setValue(previous)
    else await fillCycleItem.removeValue()
  })
}

/** Keep the first press's order even as filling a login moves it to the front of later lists. */
async function advanceCycle(
  tabId: number,
  pageKey: string,
  available: string[],
) {
  const stored = await fillCycleItem.getValue()
  const now = Date.now()
  const continues =
    stored !== null &&
    stored.tabId === tabId &&
    stored.page === pageKey &&
    now - stored.at < FILL_CYCLE_MS
  const order = continues
    ? [
        ...stored.order.filter((key) => available.includes(key)),
        ...available.filter((key) => !stored.order.includes(key)),
      ]
    : available
  const last = continues ? order.indexOf(stored.order[stored.index] ?? "") : -1
  const index = order.length ? (last + 1) % order.length : 0
  const next = order[index]
  if (next === undefined) return null
  await fillCycleItem.setValue({ tabId, page: pageKey, order, index, at: now })
  const turn = ++latestTurn
  return { next, index, undo: () => restoreCycle(turn, stored) }
}

/** The frame the fill shortcut fills: the one with a focused login field, else the top frame, else any with one. */
async function targetFrame(tabId: number) {
  const frames = (await browser.webNavigation.getAllFrames({ tabId })) ?? []
  const infos = await Promise.all(
    frames.map((frame) =>
      sendToFrame<FieldInfo>(tabId, frame.frameId, { type: "fieldInfo" }).then(
        (info) =>
          info?.hasField
            ? {
                frameId: frame.frameId,
                focused: info.focused,
                fillsPassword: info.fillsPassword,
              }
            : null,
        () => null,
      ),
    ),
  )
  const withField = infos.filter((info) => info !== null)
  const target =
    withField.find((frame) => frame.focused) ??
    withField.find((frame) => frame.frameId === 0) ??
    withField[0]
  return target ?? null
}

/**
 * Fills a matching login into the frame with the focused login field, else the top frame: the
 * first one, and on each further press soon after, the next. "noLogin" means the page has a login
 * field but no ready vault has a login for it.
 */
export async function fillFirst(
  providers: Providers,
): Promise<"filled" | "noField" | "noLogin"> {
  const tab = await activeTab()
  if (tab?.id === undefined) return "noField"
  const tabId = tab.id
  const target = await targetFrame(tabId)
  if (target === null) return "noField"
  const document = await frameDocument(tabId, target.frameId)
  if (!document) return "noField"
  const { page, documentId } = document
  // On the password step of a two-step login, the account typed on the first step is the one.
  const views = await changeFirst(
    markRecent(
      await providers.loginsForPage(page),
      await recallSignIn(tabId, siteDomainOf(page.hostname)),
    ),
    tabId,
    page,
  )
  const available = views.flatMap((view) =>
    view.logins.map((login) => cycleKeyOf(view.id, login.id)),
  )
  const pageKey = JSON.stringify([
    documentId,
    page.origin,
    page.pathname,
    target.fillsPassword,
  ])
  const reservation = await cycleTurn(() =>
    advanceCycle(tabId, pageKey, available),
  )
  if (!reservation) return "noLogin"
  const [vaultId, loginId] = JSON.parse(reservation.next) as [string, string]
  try {
    const cycling = available.length > 1
    const filled = await fillLogin(
      providers,
      tabId,
      target.frameId,
      vaultId,
      loginId,
      {
        cycling,
      },
    )
    if (!filled) {
      await reservation.undo()
      return "noField"
    }
    if (cycling)
      await sendToDocument(tabId, documentId, {
        type: "cycleHint",
        origin: page.origin,
        index: reservation.index + 1,
        total: available.length,
      }).catch(() => {})
  } catch (error) {
    await reservation.undo()
    throw error
  }
  return "filled"
}
