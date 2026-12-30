import { storage } from "wxt/utils/storage"
import { diagnostics } from "@/lib/diagnostics"
import { getSettings } from "@/lib/settings"
import type { VaultView } from "./api"
import { activeTab, webPage } from "./page"
import type { Providers } from "./providers"

const ICON_SIZES = [16, 32] as const
const iconPath = (size: number) => `/icon/${size}.png`
const READY_ICON = Object.fromEntries(
  ICON_SIZES.map((size) => [size, iconPath(size)]),
)
/** How much of the icon shows while no vault is paired or unlocked. */
const LOCKED_OPACITY = 0.4
const BADGE_COLOR = "#f9a07b"
const BADGE_TEXT_COLOR = "#17181b"
/** Tab events come in bursts, such as an activation followed by a load. */
const REFRESH_DELAY_MS = 150
/**
 * Whether the toolbar button was drawn in this browser session. Chrome keeps the icon and the
 * badges while the service worker restarts, and resets them when the browser starts or the
 * extension is reloaded or updated, which clear storage.session too.
 */
const drawnItem = storage.defineItem<boolean>("session:toolbar.drawn", {
  fallback: false,
})

let fadedIconDrawing: Promise<Record<number, ImageData>> | null = null

/** The toolbar icon faded, drawn once from the packaged icon files. */
function fadedIcon(): Promise<Record<number, ImageData>> {
  fadedIconDrawing ??= Promise.all(
    ICON_SIZES.map(async (size) => {
      const bitmap = await createImageBitmap(
        await (await fetch(iconPath(size))).blob(),
      )
      const canvas = new OffscreenCanvas(size, size)
      const context = canvas.getContext("2d")
      if (!context) throw new Error("No 2D context")
      context.globalAlpha = LOCKED_OPACITY
      context.drawImage(bitmap, 0, 0, size, size)
      return [size, context.getImageData(0, 0, size, size)] as const
    }),
  ).then(Object.fromEntries)
  // A drawing that failed is tried again next time.
  fadedIconDrawing.catch(() => {
    fadedIconDrawing = null
  })
  return fadedIconDrawing
}

/**
 * Keeps the toolbar button current: faded while no vault is paired or unlocked, and the active
 * tab's number of logins on its badge while the settings ask for it. Returns a function that asks for a refresh, for changes the
 * tab events do not cover, such as an unlock.
 */
export function watchToolbar(
  providers: Providers,
  /** Told the active tab and its page's logins after each refresh. */
  onLogins?: (
    vaults: VaultView[],
    tab: Browser.tabs.Tab | undefined,
  ) => unknown,
): () => void {
  void browser.action.setBadgeBackgroundColor({ color: BADGE_COLOR })
  void browser.action.setBadgeTextColor?.({ color: BADGE_TEXT_COLOR })

  let timer: ReturnType<typeof setTimeout> | undefined
  let ready: boolean | null = null
  /** Counts refreshes; one that finishes after a later one started is dropped. */
  let refreshes = 0
  /**
   * Raised by each refresh a caller asks for, as after an unlock or a change of the settings, and
   * where logins may have changed unannounced, as in the Passwords App: by a new document in the
   * tab, a reload included, and by a window that gets the focus. The other events of one
   * navigation, such as its new URL and its finished load, read the page's logins once.
   */
  let generation = 0
  /** The page the last refresh read the logins of, and what it found. */
  let lastRead: {
    tabId: number | undefined
    url: string | undefined
    generation: number
    vaults: VaultView[]
  } | null = null
  /** Draws the button; false when a later refresh took over. */
  const update = async (): Promise<boolean> => {
    const refreshId = ++refreshes
    const readGeneration = generation
    const tab = await activeTab()
    const previous = lastRead
    const readsSamePage =
      previous !== null &&
      previous.generation === readGeneration &&
      previous.tabId === tab?.id &&
      previous.url === tab?.url
    if (readsSamePage && diagnostics.enabled)
      diagnostics.log("toolbar.reuse", { host: webPage(tab?.url)?.hostname })
    const vaults = readsSamePage
      ? previous.vaults
      : await providers.loginsForPage(webPage(tab?.url), { passive: true })
    if (refreshId !== refreshes) {
      diagnostics.log("toolbar.superseded")
      return false
    }
    if (!readsSamePage) {
      lastRead = {
        tabId: tab?.id,
        url: tab?.url,
        generation: readGeneration,
        vaults,
      }
      void Promise.resolve(onLogins?.(vaults, tab)).catch(() => {})
    }
    const anyReady = vaults.some((vault) => vault.status === "ready")
    if (anyReady !== ready) {
      ready = anyReady
      await browser.action.setIcon(
        anyReady ? { path: READY_ICON } : { imageData: await fadedIcon() },
      )
    }
    await drawBadge(tab?.id, vaults)
    return true
  }
  let notedDrawn = false
  const draw = async () => {
    if (!(await update())) return
    if (notedDrawn) return
    notedDrawn = true
    await drawnItem.setValue(true)
  }
  const refresh = () => {
    clearTimeout(timer)
    timer = setTimeout(() => void draw().catch(() => {}), REFRESH_DELAY_MS)
  }
  const readAgain = () => {
    generation++
    refresh()
  }

  browser.tabs.onActivated.addListener(refresh)
  browser.tabs.onUpdated.addListener((_tabId, change, tab) => {
    if (tab.active && (change.url || change.status === "complete")) refresh()
  })
  // A reload keeps the URL. A frame in the page that loads another document leaves the page as
  // it was.
  browser.webNavigation.onCommitted.addListener(
    ({ tabId, frameId }) => {
      if (frameId === 0 && tabId === lastRead?.tabId) generation++
    },
    { url: [{ schemes: ["http", "https"] }] },
  )
  browser.windows.onFocusChanged.addListener((windowId) => {
    // Focus that leaves for another app leaves the last focused window's active tab as it was.
    if (windowId !== browser.windows.WINDOW_ID_NONE) readAgain()
  })
  // A worker that restarted within the browser session finds the button as the last one left it.
  void drawnItem.getValue().then((wasDrawn) => {
    if (!wasDrawn) refresh()
  }, refresh)
  return readAgain
}

async function drawBadge(
  tabId: number | undefined,
  vaults: readonly VaultView[],
): Promise<void> {
  if (tabId === undefined) return
  const count = vaults.reduce((sum, vault) => sum + vault.logins.length, 0)
  const { loginCountBadge } = await getSettings()
  // Also for logins read before: Chrome clears a tab's badge when it navigates.
  await browser.action.setBadgeText({
    tabId,
    text: count && loginCountBadge ? String(count) : "",
  })
}
