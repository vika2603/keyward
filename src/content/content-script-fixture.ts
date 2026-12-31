import { afterEach, beforeEach, expect, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { ContentScriptContext } from "wxt/utils/content-script-context"
import {
  type BackgroundApi,
  type ContentConfig,
  type ContentMessage,
  contentEnvelope,
} from "@/background/api"
import contentScript from "@/entrypoints/content"
import { stubLayout, trusted } from "./test-support"

type Request = {
  [K in keyof BackgroundApi]: { type: K; payload: BackgroundApi[K]["payload"] }
}[keyof BackgroundApi]

const ACTIVE_CONFIG: ContentConfig = {
  active: true,
  scanCodes: false,
  menuTrigger: "focus",
  takeOverPasskeys: false,
  bitwardenPasskeys: false,
  theme: "light",
  language: "en",
}

/**
 * Runs the content script in the current document with a background that turns it on. Returns the
 * requests it made, the background's answers to change, and a way to send it the background's
 * messages.
 */
async function runScript({
  html,
  config = {},
  hasCodes = false,
  holdMenuSessions = false,
}: {
  html?: string
  config?: Partial<ContentConfig>
  /** Whether a vault has one-time codes for the page. */
  hasCodes?: boolean
  /** Whether the menu's session requests wait until `answerMenuSession` answers them. */
  holdMenuSessions?: boolean
} = {}) {
  if (html !== undefined) document.body.innerHTML = html
  const requests: Request[] = []
  const replies: Partial<Record<keyof BackgroundApi, unknown>> = {
    "content.init": { ...ACTIVE_CONFIG, ...config },
    "content.openMenu": { token: "menu-token" },
    "content.hasCodes": hasCodes,
  }
  const heldMenuSessions: (() => void)[] = []
  fakeBrowser.runtime.onMessage.addListener(
    (message, _sender, sendResponse: (response: unknown) => void) => {
      const request = message as Request & { keyward?: number }
      if (request?.keyward !== 1) return false
      requests.push({ type: request.type, payload: request.payload } as Request)
      const answer = () =>
        sendResponse({ ok: true, value: replies[request.type] ?? null })
      if (holdMenuSessions && request.type === "content.openMenu")
        heldMenuSessions.push(answer)
      else answer()
      return true
    },
  )
  /** Answers a held session request, counted from 0 in the order they were made. */
  const answerMenuSession = async (index: number): Promise<void> => {
    const answer = heldMenuSessions[index]
    if (!answer) throw new Error(`No menu session request ${index}`)
    answer()
    await vi.advanceTimersByTimeAsync(0)
  }
  const ctx = new ContentScriptContext("content")
  await contentScript.main(ctx)
  /** Delivers a message from the background and returns the content script's answer. */
  const send = async (message: ContentMessage): Promise<unknown> => {
    let answer: unknown
    await Promise.all(
      await fakeBrowser.runtime.onMessage.trigger(
        contentEnvelope(message),
        { id: fakeBrowser.runtime.id },
        (response: unknown) => {
          answer = response
        },
      ),
    )
    return answer
  }
  return { ctx, requests, replies, send, answerMenuSession }
}

/** Register one isolated browser and document per test and abort the running script on teardown. */
export function setupContentScript() {
  let ctx: ContentScriptContext | undefined

  beforeEach(() => {
    fakeBrowser.reset()
    vi.useFakeTimers()
    stubLayout()
  })

  afterEach(() => {
    ctx?.abort()
    ctx = undefined
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.head.innerHTML = ""
    document.body.innerHTML = ""
  })

  return async function startContentScript(
    options?: Parameters<typeof runScript>[0],
  ) {
    const page = await runScript(options)
    ctx = page.ctx
    return page
  }
}

export const SIGN_IN = `
  <form>
    <input name="username">
    <input type="password" name="password">
    <button>Sign in</button>
  </form>`

/** Longer than the wait after a page change and shorter than the regular rescan. */
export const SETTLE_MS = 500

export function input(selector: string): HTMLInputElement {
  const found = document.querySelector<HTMLInputElement>(selector)
  if (!found) throw new Error(`No ${selector} in the page`)
  return found
}

export function focusByUser(field: HTMLInputElement): void {
  field.dispatchEvent(
    trusted(new FocusEvent("focusin", { bubbles: true, composed: true })),
  )
}

type FillMessage = ContentMessage<"fill">

export const TWO_SIGN_INS = `
  <form>
    <input name="first-username">
    <input type="password" name="first-password">
  </form>
  <form>
    <input name="second-username">
    <input type="password" name="second-password">
  </form>`

/** The values of the page's fields that have one, by field name. */
export function filled(): Record<string, string> {
  return Object.fromEntries(
    [...document.querySelectorAll("input")]
      .filter((field) => field.value)
      .map((field) => [field.name, field.value]),
  )
}

export function menuIsOpen(): boolean {
  return document.querySelector("iframe") !== null
}

export async function openMenuOn(field: HTMLInputElement): Promise<void> {
  focusByUser(field)
  await vi.advanceTimersByTimeAsync(0)
  expect(menuIsOpen()).toBe(true)
}

export function login(origin = location.origin): FillMessage {
  return {
    type: "fill",
    origin,
    username: "user@example.com",
    password: "{{SECRET_xbfqywla}}",
    fields: [],
    autoSubmit: false,
  }
}
