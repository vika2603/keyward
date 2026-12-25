import { storage } from "wxt/utils/storage"
import { type Language, resolveLanguage } from "@/lib/i18n/language"
import { VaultError } from "@/lib/providers/types"
import { getSettings, settingsItem } from "@/lib/settings"
import { oneTimeCode } from "@/lib/totp"
import type { PopupView } from "./api"
import { frameUrl, webPage } from "./page"
import { sessionMap } from "./session-map"

const MENU_ID = "setUpCode"
/** The menu's only text; kept here so the background does not carry the whole catalog. */
const MENU_TITLES: Record<Language, string> = {
  "zh-CN": "用 Keyward 设置验证码",
  en: "Set Up Verification Code with Keyward",
}
const pendingItem = storage.defineItem<PendingSetup>(
  "session:codeSetup.pending",
)
/** A key picked from a page is set up within this time, or picked again. */
const PENDING_MAX_AGE_MS = 10 * 60_000
const MAX_URI_LENGTH = 4096
/** A PNG of at most 400 by 400 pixels, as the content script sends it. */
const MAX_IMAGE_LENGTH = 1_000_000
const IMAGE_PREFIX = "data:image/png;base64,"

/** The key a page offers under the pointer, per tab; it never leaves the background. */
const candidates = sessionMap<{ uri: string; frameId: number }>(
  "session:codeSetup.candidates",
)
/** Settles once this worker has made the menu item, which it can only show after that. */
let menuMade: Promise<void> | undefined

/** An authenticator key picked from a page, waiting for the popup to say where it goes. */
interface PendingSetup {
  uri: string
  /** The page of the frame the key was picked in, which may be an embedded one of another site. */
  pageUrl: string
  at: number
}

/** The URI if text is an `otpauth://totp/` key that codes can be made from. */
function setupUri(text: string): string | null {
  const uri = text.trim()
  if (!/^otpauth:\/\/totp\//i.test(uri) || uri.length > MAX_URI_LENGTH)
    return null
  try {
    oneTimeCode(uri)
    return uri
  } catch {
    return null
  }
}

/** The text of a QR code in a PNG, read on a white background so transparent codes read too. */
async function decodeQr(dataUrl: string): Promise<string | null> {
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob())
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const context = canvas.getContext("2d")
  if (!context) return null
  context.fillStyle = "#ffffff"
  context.fillRect(0, 0, bitmap.width, bitmap.height)
  context.drawImage(bitmap, 0, 0)
  const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height)
  // Inlined into the background's one classic script, where it runs on the first picture.
  const { default: jsQR } = await import("jsqr")
  return (
    jsQR(data, bitmap.width, bitmap.height, {
      inversionAttempts: "attemptBoth",
    })?.data ?? null
  )
}

/**
 * Records what a frame offers under the pointer: a link's URI or a picture that may be a QR code.
 * The menu item shows while a key was found; returns whether one was.
 */
export async function offerCandidate(
  tabId: number,
  frameId: number,
  candidate: { uri?: unknown; image?: unknown },
): Promise<boolean> {
  let uri: string | null = null
  if (typeof candidate.uri === "string") uri = setupUri(candidate.uri)
  else if (
    typeof candidate.image === "string" &&
    candidate.image.startsWith(IMAGE_PREFIX) &&
    candidate.image.length <= MAX_IMAGE_LENGTH
  ) {
    const text = await decodeQr(candidate.image).catch(() => null)
    uri = text ? setupUri(text) : null
  }
  if (uri) {
    const found = { uri, frameId }
    await candidates.update(tabId, () => found)
  } else {
    await candidates.remove(tabId)
  }
  await showMenu(uri !== null)
  return uri !== null
}

/** Withdraws what the tab's earlier page offered, as a new page loaded there does not. */
export async function forgetCandidate(tabId: number): Promise<void> {
  if (!(await candidates.get(tabId))) return
  await candidates.remove(tabId)
  await showMenu(false)
}

async function showMenu(visible: boolean): Promise<void> {
  await menuMade
  await browser.contextMenus.update(MENU_ID, { visible }).catch(() => {})
}

/**
 * The authenticator key picked from a page, with that page; throws `noSetup` when none is waiting
 * or it has waited too long.
 */
export async function pendingSetup(): Promise<{
  uri: string
  page: URL
}> {
  const pending = await pendingItem.getValue()
  const page = pending ? webPage(pending.pageUrl) : null
  if (!pending || !page || Date.now() - pending.at > PENDING_MAX_AGE_MS) {
    throw new VaultError("No verification code to set up", "noSetup")
  }
  return { uri: pending.uri, page }
}

export async function finishSetup(): Promise<void> {
  await pendingItem.removeValue()
}

async function makeCodeMenu(cleared: boolean) {
  const { language } = await getSettings()
  const visible = !(await candidates.isEmpty())
  if (!cleared) await browser.contextMenus.remove(MENU_ID).catch(() => {})
  browser.contextMenus.create({
    id: MENU_ID,
    title: MENU_TITLES[resolveLanguage(language)],
    contexts: ["all"],
    visible,
  })
}

/** Chrome keeps native menus across workers. Remove even untracked rows from interrupted
 * renders, then restore the independent QR action before processing pointer updates. */
export function resetContextMenus(): Promise<void> {
  if (!menuMade) return browser.contextMenus.removeAll()
  const reset = menuMade.then(async () => {
    await browser.contextMenus.removeAll()
    await makeCodeMenu(true)
  })
  menuMade = reset.catch(() => {})
  return reset
}

/**
 * Adds the "set up verification code" item to the page's context menu. It is shown only while the
 * pointer is on a QR code or link with an authenticator key; choosing it opens the popup, which
 * asks where the key goes.
 */
export function watchCodeSetup(openPopup: (view: PopupView) => void): void {
  menuMade = makeCodeMenu(false).catch(() => {})
  settingsItem.watch((next, previous) => {
    if (next?.language !== previous?.language)
      void browser.contextMenus
        .update(MENU_ID, {
          title: MENU_TITLES[resolveLanguage(next?.language ?? "system")],
        })
        .catch(() => {})
  })

  browser.contextMenus.onClicked.addListener(async (info, tab) => {
    if (info.menuItemId !== MENU_ID || tab?.id === undefined) return
    const candidate = await candidates.get(tab.id)
    if (!candidate || candidate.frameId !== info.frameId) return
    const page = await frameUrl(tab.id, candidate.frameId).catch(() => null)
    if (!page) return
    await pendingItem.setValue({
      uri: candidate.uri,
      pageUrl: page.href,
      at: Date.now(),
    })
    openPopup({ name: "codeSetup" })
  })
  // The item belongs to what the pointer is on in one tab.
  browser.tabs.onActivated.addListener(() => {
    void candidates.clear().catch(() => {})
    void showMenu(false)
  })
  browser.tabs.onRemoved.addListener((tabId) => {
    void candidates.remove(tabId).catch(() => {})
  })
}
