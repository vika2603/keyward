import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  type BrowserContext,
  chromium,
  type FrameLocator,
  type Locator,
  type Page,
  type Worker,
} from "playwright-core"
import type { PopupView } from "@/background/api"
import { overlays } from "@/lib/i18n/messages/overlays"
import type { StoredAccount } from "@/lib/providers/bitwarden/account-store"
import type { MockBitwardenServer } from "./mock-bitwarden"

declare const chrome: typeof browser

const DEBUG_BUILD = process.env.KEYWARD_DEBUG === "1"
const EXTENSION_DIR = path.resolve(
  import.meta.dirname,
  DEBUG_BUILD ? "../.output/chrome-mv3-debug" : "../.output/chrome-mv3",
)

/**
 * How long a case waits before taking it that Keyward shows nothing. The control cases show the
 * same icon, menu or prompt well within it.
 */
export const ABSENCE_WAIT_MS = 1500

const POPUP_REQUEST_TIMEOUT_MS = 10_000
const POPUP_REQUEST_POLL_MS = 50
const POPUP_CLOSE_TIMEOUT_MS = 10_000
const SAVE_PROMPT_CLOSE_TIMEOUT_MS = 10_000
const OVERLAY_CLICK_TIMEOUT_MS = 10_000
/** The longest an overlay takes to show the notice for a click it turned away, after the click. */
const CLICK_GUARD_NOTICE_MS = 150
const OVERLAY_CLICK_RETRY_MS = 100

const DEFAULT_SETTINGS = {
  appleEnabled: false,
  menuTrigger: "focus",
  takeOverPasskeys: true,
  askSave: true,
  askUpdate: true,
  httpAuth: true,
  language: "en",
} as const

// Only the save prompt still shows a guard notice while settling. A rejected
// menu click must fail the test instead of silently retrying a user's action.
const CLICK_GUARD_NOTICE = new RegExp(
  `^(?:${overlays["overlay.prompt.guard"]
    .map((text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|")})$`,
)

/**
 * Clicks a button that makes the popup close itself, and waits until it has. The popup can be gone
 * before Playwright has confirmed the click, which then fails although it went through.
 */
export async function clickToClose(button: Locator): Promise<void> {
  await Promise.all([
    button.page().waitForEvent("close", { timeout: POPUP_CLOSE_TIMEOUT_MS }),
    button
      .click({ timeout: POPUP_CLOSE_TIMEOUT_MS })
      .catch((error: unknown) => {
        if (!String(error).includes("has been closed")) throw error
      }),
  ])
}

/**
 * Waits for the page's save prompt to close, which it does once the background has written the
 * login and synced the vault. A sync still running would write over the vault a later case seeds.
 */
export async function savePromptClosed(page: Page): Promise<void> {
  await page
    .locator('iframe[src*="save-prompt.html"]')
    .waitFor({ state: "detached", timeout: SAVE_PROMPT_CLOSE_TIMEOUT_MS })
}

/**
 * The save prompt's heading when it reads exactly `title`. Role names otherwise match any name
 * that contains them, case aside, and "Save this login?" is part of "Unlock to save this login?".
 */
export function promptHeading(frame: FrameLocator, title: string): Locator {
  return frame.getByRole("heading", { name: title, exact: true })
}

/**
 * Waits until an overlay's frame reaches around the middle of `target`. The frame grows a moment
 * after its content does, as when a row unfolds a list, and a click would land on the page below
 * it until then.
 */
async function frameHolds(frame: FrameLocator, target: Locator): Promise<void> {
  const holds = async () => {
    await target.scrollIntoViewIfNeeded({ timeout: OVERLAY_CLICK_TIMEOUT_MS })
    const [row, overlay] = await Promise.all([
      target.boundingBox(),
      frame.owner().boundingBox(),
    ])
    if (!row || !overlay) return false
    const middle = row.y + row.height / 2
    return middle > overlay.y && middle < overlay.y + overlay.height
  }
  const deadline = Date.now() + OVERLAY_CLICK_TIMEOUT_MS
  while (!(await holds())) {
    if (Date.now() > deadline)
      throw new Error("The overlay's frame does not reach the target")
    await new Promise((resolve) => setTimeout(resolve, OVERLAY_CLICK_RETRY_MS))
  }
}

/**
 * Clicks `target` in the frame of an in-page overlay, or does `act` on it instead, as pressing
 * Enter on it. Only a save prompt can retry an early click.
 */
export async function clickOverlay(
  frame: FrameLocator,
  target: Locator,
  act: (target: Locator) => Promise<void> = (locator) =>
    locator.click({ timeout: OVERLAY_CLICK_TIMEOUT_MS }),
): Promise<void> {
  const guardNotice = frame
    .getByRole("alert")
    .filter({ hasText: CLICK_GUARD_NOTICE })
  const turnedAway = () =>
    guardNotice
      .waitFor({ state: "visible", timeout: CLICK_GUARD_NOTICE_MS })
      .then(
        () => true,
        () => false,
      )
  const deadline = Date.now() + OVERLAY_CLICK_TIMEOUT_MS
  await target.waitFor({ state: "visible", timeout: OVERLAY_CLICK_TIMEOUT_MS })
  await frameHolds(frame, target)
  await act(target)
  while (await turnedAway()) {
    if (Date.now() > deadline)
      throw new Error("The overlay kept turning the click away")
    // A notice left in place would read as the next click's.
    await guardNotice
      .getByRole("button")
      .click({ timeout: OVERLAY_CLICK_TIMEOUT_MS })
    await guardNotice.waitFor({
      state: "detached",
      timeout: OVERLAY_CLICK_TIMEOUT_MS,
    })
    await new Promise((resolve) => setTimeout(resolve, OVERLAY_CLICK_RETRY_MS))
    await act(target)
  }
}

/**
 * Resolves a Chrome for Testing / Chromium binary for headless extension testing.
 * Checks PLAYWRIGHT_CHROMIUM_EXECUTABLE first, then Playwright's local browser cache.
 */
export function findChromiumExecutable(): string {
  const fromEnv = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?.trim()
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv

  const defaultExecutable = chromium.executablePath()
  if (defaultExecutable && fs.existsSync(defaultExecutable))
    return defaultExecutable

  const cacheRoots = [
    path.join(os.homedir(), "Library/Caches/ms-playwright"),
    path.join(os.homedir(), ".cache/ms-playwright"),
  ]
  const relativeCandidates = [
    "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
    "chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
    "chrome-linux64/chrome",
    "chrome-linux/chrome",
  ]
  for (const root of cacheRoots) {
    if (!fs.existsSync(root)) continue
    const dirs = fs
      .readdirSync(root)
      .filter((entry) => entry.startsWith("chromium-"))
      .sort()
      .reverse()
    for (const dir of dirs) {
      for (const relative of relativeCandidates) {
        const candidate = path.join(root, dir, relative)
        if (fs.existsSync(candidate)) return candidate
      }
    }
  }
  return defaultExecutable
}

export interface ExtensionHarness {
  lockFromElsewhere: () => Promise<void>
  context: BrowserContext
  /** Chrome's user data folder, which also holds the manifests of native messaging hosts. */
  profileDir: string
  serviceWorker: Worker
  extensionId: string
  extensionUrl: (pagePath: string) => string
  seedBitwarden: (input: {
    server: MockBitwardenServer
    unlocked?: boolean
    name?: string
    settings?: Record<string, unknown>
  }) => Promise<string>
  clearStorage: (settings?: Record<string, unknown>) => Promise<void>
  openExtensionPage: (
    pagePath: string,
    options?: {
      timeout?: number
      viewport?: { width: number; height: number }
    },
  ) => Promise<Page>
  openRequestedPopup: (view: PopupView["name"]) => Promise<Page>
  close: () => Promise<void>
}

/** Stop only Keyward's worker in the disposable profile. Chrome can reuse its CDP
 * target ID, so verify a fresh execution context after the page wakes the worker. */
export async function restartWorker(
  extension: ExtensionHarness,
  page: Page,
  worker: Worker,
  wake: () => Promise<unknown> = () =>
    page.reload({ waitUntil: "networkidle" }),
) {
  const session = await extension.context.newCDPSession(page)
  const previous = await worker.evaluate(() => {
    performance.mark("before-restart")
    return performance.timeOrigin
  })
  try {
    const running = (await session.send("Target.getTargets")).targetInfos.find(
      (each) => each.type === "service_worker" && each.url === worker.url(),
    )
    if (!running) throw new Error("Keyward worker not running")
    await session.send("Target.closeTarget", { targetId: running.targetId })
  } finally {
    await session.detach()
  }

  await wake()
  const current = extension.context
    .serviceWorkers()
    .find((each) => each.url() === worker.url())
  if (!current) throw new Error("Keyward worker did not wake")
  const fresh = await current.evaluate(() => ({
    started: performance.timeOrigin,
    marks: performance.getEntriesByName("before-restart").length,
  }))
  if (fresh.started <= previous || fresh.marks !== 0)
    throw new Error("The previous worker is still running")
  return current
}

/**
 * Launches headless Chrome for Testing with Keyward's built MV3 extension loaded in an isolated
 * temporary profile (never touches the user's Chrome or steals window focus).
 */
export async function launchExtension({
  showsScrollbars = false,
}: {
  /** Playwright hides scrollbars, which then take no space from the page. */
  showsScrollbars?: boolean
} = {}): Promise<ExtensionHarness> {
  if (!fs.existsSync(path.join(EXTENSION_DIR, "manifest.json"))) {
    throw new Error(
      `Missing extension build at ${EXTENSION_DIR}. Run "pnpm ${DEBUG_BUILD ? "build:debug" : "build"}" before E2E tests.`,
    )
  }
  const executablePath = findChromiumExecutable()
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "keyward-e2e-"))

  const context = await chromium.launchPersistentContext(profileDir, {
    headless: true,
    executablePath,
    ignoreDefaultArgs: showsScrollbars ? ["--hide-scrollbars"] : [],
    args: [
      `--disable-extensions-except=${EXTENSION_DIR}`,
      `--load-extension=${EXTENSION_DIR}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-dev-shm-usage",
    ],
  })

  let serviceWorker = context.serviceWorkers()[0]
  if (!serviceWorker) {
    serviceWorker = await context.waitForEvent("serviceworker", {
      timeout: 15_000,
    })
  }
  const extensionId = new URL(serviceWorker.url()).host
  const extensionUrl = (pagePath: string) =>
    `chrome-extension://${extensionId}/${pagePath.replace(/^\//, "")}`

  // Headless Chrome opens the toolbar popup unseen, and a test opening popup.html in a tab closes
  // it, which ends the prompt it shows. Tests open popup.html themselves, so it stays shut.
  await serviceWorker.evaluate(() => {
    const { action } = chrome
    action.openPopup = async () => {}
  })

  const seedBitwarden: ExtensionHarness["seedBitwarden"] = async ({
    server,
    unlocked = true,
    name = "E2E Vault",
    settings,
  }) => {
    const accountId = `${server.url}|${server.userId}`
    const account: StoredAccount = {
      id: accountId,
      userId: server.userId,
      email: server.email,
      name,
      server: server.url,
      kdf: { type: 0, iterations: 5000 },
      salt: server.email.toLowerCase(),
      wrappedUserKey: server.wrappedUserKey,
      encryptedRefreshToken: server.encrypt("mock-refresh-token") ?? "",
    }
    const syncData = {
      Profile: {
        Id: server.userId,
        Email: server.email,
        PrivateKey: server.state.privateKey,
        Organizations: server.state.organizations,
      },
      Folders: server.state.folders,
      Collections: server.state.collections,
      Ciphers: server.state.ciphers,
      Domains: {
        EquivalentDomains: server.state.equivalentDomains,
        GlobalEquivalentDomains: [],
      },
    }
    await serviceWorker.evaluate(
      async ({
        storedAccount,
        userKeyBase64,
        sync,
        isUnlocked,
        nextSettings,
        defaultSettings,
      }) => {
        const storage = chrome.storage
        const now = Date.now()
        await storage.local.clear()
        await storage.session.clear()
        await storage.local.set({
          "bitwarden.accounts": [storedAccount],
          [`bitwarden.sync.${storedAccount.id}`]: { syncedAt: now, data: sync },
          [`bitwarden.syncedAt.${storedAccount.id}`]: now,
          settings: { ...defaultSettings, ...(nextSettings ?? {}) },
          "sources.changedAt": now,
        })
        if (isUnlocked) {
          // The auto-lock alarm locks an unlocked account with no last use within a minute.
          await storage.session.set({
            [`bitwarden.activity.${storedAccount.id}`]: now,
            [`bitwarden.session.${storedAccount.id}`]: {
              userKey: userKeyBase64,
              accessToken: "e2e-token",
              accessTokenExpiresAt: now + 3_600_000,
              refreshToken: "mock-refresh-token",
            },
          })
        }
      },
      {
        storedAccount: account,
        userKeyBase64: server.userKey.toBase64(),
        sync: syncData,
        isUnlocked: unlocked,
        nextSettings: settings,
        defaultSettings: DEFAULT_SETTINGS,
      },
    )
    return accountId
  }

  const clearStorage: ExtensionHarness["clearStorage"] = async (settings) => {
    await serviceWorker.evaluate(
      async ({ nextSettings, defaultSettings }) => {
        const storage = chrome.storage
        await storage.local.clear()
        await storage.session.clear()
        await storage.local.set({
          settings: { ...defaultSettings, ...(nextSettings ?? {}) },
          "sources.changedAt": Date.now(),
        })
      },
      { nextSettings: settings, defaultSettings: DEFAULT_SETTINGS },
    )
  }

  const openExtensionPage: ExtensionHarness["openExtensionPage"] = async (
    pagePath,
    options,
  ) => {
    const page = await context.newPage()
    await page.goto(extensionUrl(pagePath), { waitUntil: "networkidle" })
    if (options?.timeout !== undefined) page.setDefaultTimeout(options.timeout)
    if (options?.viewport) await page.setViewportSize(options.viewport)
    return page
  }

  /** The name of the view the background last asked the popup to open on, until a popup takes it. */
  const requestedPopupView = () =>
    serviceWorker.evaluate(async () => {
      const storage = chrome.storage
      const view = (await storage.session.get("popup.view"))["popup.view"]
      const hasName =
        typeof view === "object" && view !== null && "name" in view
      return hasName ? String(view.name) : null
    })

  /**
   * Opens popup.html once the background has asked for the popup on `view`, as the toolbar popup
   * would open then. The background asks only once its prompt is pending; popup.html opened
   * sooner finds no prompt and shows the main view.
   */
  const openRequestedPopup: ExtensionHarness["openRequestedPopup"] = async (
    view,
  ) => {
    const deadline = Date.now() + POPUP_REQUEST_TIMEOUT_MS
    while ((await requestedPopupView()) !== view) {
      if (Date.now() > deadline)
        throw new Error(`The popup was not asked to open on the ${view} view`)
      await new Promise((resolve) => setTimeout(resolve, POPUP_REQUEST_POLL_MS))
    }
    return openExtensionPage("popup.html")
  }

  /** Locks every vault as the lock shortcut does, from a window that saves no view of its own. */
  async function lockFromElsewhere(): Promise<void> {
    const window = await openExtensionPage("popup.html?window=1")
    await window.evaluate(() =>
      chrome.runtime.sendMessage({
        keyward: 1,
        type: "popup.lockAll",
        payload: null,
      }),
    )
    await window.close()
  }

  const close = async () => {
    await context.close().catch(() => {})
    fs.rmSync(profileDir, { recursive: true, force: true })
  }

  return {
    context,
    profileDir,
    serviceWorker,
    extensionId,
    extensionUrl,
    seedBitwarden,
    clearStorage,
    openExtensionPage,
    openRequestedPopup,
    lockFromElsewhere,
    close,
  }
}

/** Keep the site active in its normal window while the popup receives input and animation frames. */
export async function openPopupWindow(
  extension: ExtensionHarness,
  pagePath: string,
  width: number,
  height: number,
) {
  const opened = extension.context.waitForEvent("page", { timeout: 5000 })
  await extension.serviceWorker.evaluate(
    async (options) => {
      const { windows } = chrome
      await windows.create({ ...options, type: "popup" })
    },
    { url: extension.extensionUrl(pagePath), width, height },
  )
  return opened
}
