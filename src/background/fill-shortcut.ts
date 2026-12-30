import { storage } from "wxt/utils/storage"
import { diagnostics } from "@/lib/diagnostics"
import { serialQueue } from "@/lib/serial-queue"
import { siteDomainOf } from "@/lib/site"
import { fillLogin } from "./autofill"
import { errorCode } from "./error-code"
import { likeliestFirst } from "./likeliest-login"
import { activeTab, frameDocument, sendToDocument, sendToFrame } from "./page"
import { changeFirst } from "./password-change"
import type { Providers } from "./providers"
import { type LoginRef, markRecent, recallSignIn } from "./recent-usernames"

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

function cycleKeyOf({ vaultId, loginId }: LoginRef): string {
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
  logins: readonly LoginRef[],
) {
  const stored = await fillCycleItem.getValue()
  const now = Date.now()
  const continues =
    stored !== null &&
    stored.tabId === tabId &&
    stored.page === pageKey &&
    now - stored.at < FILL_CYCLE_MS
  const available = logins.map(cycleKeyOf)
  let order = available
  if (continues) {
    const currentKeys = new Set(available)
    const previousKeys = new Set(stored.order)
    order = [
      ...stored.order.filter((key) => currentKeys.has(key)),
      ...available.filter((key) => !previousKeys.has(key)),
    ]
  }
  const last = continues ? order.indexOf(stored.order[stored.index] ?? "") : -1
  const index = order.length ? (last + 1) % order.length : 0
  const nextKey = order[index]
  if (nextKey === undefined) return null
  const next = logins[available.indexOf(nextKey)]
  if (!next) return null
  await fillCycleItem.setValue({ tabId, page: pageKey, order, index, at: now })
  const turn = ++latestTurn
  return { next, index, undo: () => restoreCycle(turn, stored) }
}

/** The frame the fill shortcut fills: the one with a focused login field, else the top frame, else any with one. */
async function targetFrame(tabId: number, parentId?: number) {
  let failed = 0
  const frames = (await browser.webNavigation.getAllFrames({ tabId })) ?? []
  const infos = await Promise.all(
    frames.map((frame) =>
      sendToFrame(tabId, frame.frameId, { type: "fieldInfo" }, parentId).then(
        (info) =>
          info?.hasField
            ? {
                frameId: frame.frameId,
                focused: info.focused,
                fillsPassword: info.fillsPassword,
              }
            : null,
        () => {
          failed++
          return null
        },
      ),
    ),
  )
  const withField = infos.filter((info) => info !== null)
  const target =
    withField.find((frame) => frame.focused) ??
    withField.find((frame) => frame.frameId === 0) ??
    withField[0]
  if (target)
    diagnostics.log("shortcut.target", {
      parentId,
      frames: frames.length,
      isTopFrame: target.frameId === 0,
    })
  else
    diagnostics.log("shortcut.noField", {
      parentId,
      frames: frames.length,
      failed,
    })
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
  const span = diagnostics.enabled
    ? diagnostics.begin({
        channel: "worker",
        source: "background",
        operation: "shortcut.fill",
      })
    : undefined
  if (!span) return runShortcut(providers)
  try {
    const outcome = await runShortcut(providers, span.id)
    span.finish({
      status: "ok",
      result: { booleanResult: outcome === "filled" },
    })
    return outcome
  } catch (error) {
    const code = errorCode(error)
    span.finish({
      status: code === "cancelled" ? "cancelled" : "error",
      error: code,
    })
    throw error
  }
}

async function runShortcut(
  providers: Providers,
  parentId?: number,
): Promise<"filled" | "noField" | "noLogin"> {
  const tab = await activeTab()
  if (tab?.id === undefined) {
    diagnostics.log("shortcut.noTab", { parentId })
    return "noField"
  }
  const tabId = tab.id
  const target = await targetFrame(tabId, parentId)
  if (target === null) return "noField"
  const document = await frameDocument(tabId, target.frameId)
  if (!document) {
    diagnostics.log("shortcut.noDocument", { parentId })
    return "noField"
  }
  const { page, documentId } = document
  // On the password step of a two-step login, the account typed on the first step is the one.
  const recent = await recallSignIn(tabId, siteDomainOf(page.hostname))
  const views = await providers.loginsForPage(
    page,
    { withoutCodes: true },
    parentId,
  )
  const available = likeliestFirst(
    await changeFirst(markRecent(views, recent), tabId, page),
    recent,
    page,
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
  if (!reservation) {
    diagnostics.log("shortcut.noLogin", { parentId, host: page.hostname })
    return "noLogin"
  }
  const { vaultId, loginId } = reservation.next
  try {
    const cycling = available.length > 1
    if (cycling)
      diagnostics.log("shortcut.cycle", {
        parentId,
        host: page.hostname,
        matches: available.length,
      })
    const filled = await fillLogin(
      providers,
      tabId,
      target.frameId,
      vaultId,
      loginId,
      { cycling, parentId },
    )
    if (!filled) {
      await reservation.undo()
      return "noField"
    }
    if (cycling)
      await sendToDocument(
        tabId,
        documentId,
        {
          type: "cycleHint",
          origin: page.origin,
          index: reservation.index + 1,
          total: available.length,
        },
        ...(parentId === undefined ? [] : [parentId]),
      ).catch(() => {})
  } catch (error) {
    await reservation.undo()
    throw error
  }
  return "filled"
}
