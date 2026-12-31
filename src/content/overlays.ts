import type { ContentScriptContext } from "wxt/utils/content-script-context"
import type { Language } from "@/lib/i18n/language"
import type { OverlayMessage } from "@/lib/overlay-protocol"
import { PROMPT_WIDTH } from "@/lib/overlay-protocol"
import {
  deepActiveElement,
  deepInputs,
  eventOrigin,
  focusIsElsewhere,
  modalContainerOf,
} from "./deep-dom"
import { isContextAlive } from "./extension-messages"
import {
  restoreFieldAutocomplete,
  suppressFieldAutocomplete,
} from "./field-hints"
import { fieldKey } from "./field-roles"
import { rectKeyOf } from "./field-visibility"
import { FocusReturn } from "./focus-return"
import { placeBeside } from "./overlay-placement"
import type { PageEvents } from "./page-events"
import { promotePopover, supportsPopover } from "./popover"

/** Room around the overlay's card for its shadow, inside the iframe. */
const SHADOW_MARGIN = 8
/** The highest z-index there is, so that no page element covers an overlay. */
const OVERLAY_Z_INDEX = "2147483647"
/** The save prompt's distance from the top right corner of the window. */
const PROMPT_INSET = 12
/** The menu is as wide as its field, within limits that keep its rows readable. */
const MENU_MIN_WIDTH = 280
const MENU_MAX_WIDTH = 480
const GAP = 6
const MAX_HEIGHT = 600

interface IframeUi {
  wrapper: HTMLDivElement
  iframe: HTMLIFrameElement
}

type OverlayPage = "/inline-menu.html" | "/save-prompt.html"

/** The frames' accessible names; kept here so the content script does not carry the whole catalog. */
const FRAME_TITLES: Record<OverlayPage, Record<Language, string>> = {
  "/inline-menu.html": {
    en: "Keyward password menu",
    "zh-CN": "Keyward 密码菜单",
  },
  "/save-prompt.html": {
    en: "Keyward save prompt",
    "zh-CN": "Keyward 保存提示",
  },
}

/**
 * Sets inline styles with priority over every page stylesheet: `all: initial` first, so that no
 * page rule (transforms, clipping, blending and the like) reaches the element, then the given values.
 */
function lockStyle(element: HTMLElement, styles: Record<string, string>): void {
  element.removeAttribute("style")
  element.style.setProperty("all", "initial", "important")
  for (const [name, value] of Object.entries(styles))
    element.style.setProperty(name, value, "important")
}

/**
 * One extension page shown in an iframe over the web page. The page reports its height through the
 * background; until then the frame stays hidden. The frame and its wrapper sit in the page's DOM,
 * so a change the page makes to them closes the overlay, and any move is reported to the frame,
 * which then waits before it accepts a click (see `useClickGuard`).
 */
class Overlay {
  private ui: IframeUi | null = null
  private anchor: HTMLElement = document.documentElement
  private height = 0
  private menuHeightLimit: number | null = null
  private readonly origin: string
  /** The frame's width, card and shadow room together. */
  private width = PROMPT_WIDTH + SHADOW_MARGIN * 2
  private observer: MutationObserver | null = null
  private watchFrame = 0
  private lastRect = ""
  private expected = ""
  private token = ""

  get sessionToken() {
    return this.token
  }

  matches(token: string) {
    return token === this.token
  }
  private loaded = false
  private pendingFocus = false
  /** What the frame filters its list by, posted with the token once the frame has loaded. */
  private query = ""
  private requested = false
  /** Every wrapper this overlay put in the page, including removed ones whose removal is still reported. */
  private readonly wrappers = new WeakSet<Node>()

  constructor(
    private readonly ctx: ContentScriptContext,
    private readonly page: OverlayPage,
    private readonly onTampered: () => void,
    /** The color scheme the extension page will use, which the iframe element must declare too. */
    private readonly scheme: () => "light" | "dark",
    /** The language of the frame's name, which screen readers announce for it. */
    private readonly language: () => Language,
    /** Optional per-frame hook while the overlay is open, such as keeping position synced with its field. */
    private readonly onFrame?: () => void,
  ) {
    this.origin = new URL(browser.runtime.getURL(page)).origin
    ctx.onInvalidated(() => this.hide())
  }

  get iframe(): HTMLIFrameElement | null {
    return this.ui?.iframe ?? null
  }

  /** Only the extension document in the target frame may receive these messages. */
  private post(iframe: HTMLIFrameElement | null, message: OverlayMessage) {
    iframe?.contentWindow?.postMessage(message, this.origin)
  }

  /** Shows the page; `token` is posted only to this frame, whose requests must carry it. */
  show(token: string, anchor: HTMLElement = document.documentElement): void {
    this.hide()
    if (!isContextAlive(this.ctx)) return
    this.anchor = anchor.isConnected ? anchor : document.documentElement
    this.height = 0
    this.menuHeightLimit = null
    this.token = token
    this.loaded = false
    this.pendingFocus = false
    this.query = ""
    this.requested = false
    const wrapper = document.createElement("div")
    const iframe = document.createElement("iframe")
    iframe.src = browser.runtime.getURL(this.page)
    wrapper.append(iframe)
    // A frame of another origin than the page may ask for a passkey only when its element
    // allows it before the frame loads; the save prompt asks for one to unlock a vault.
    if (this.page === "/save-prompt.html")
      iframe.allow = "publickey-credentials-get"
    if (supportsPopover(wrapper)) wrapper.setAttribute("popover", "manual")
    lockStyle(wrapper, {
      position: "fixed",
      "z-index": OVERLAY_Z_INDEX,
      display: "block",
      width: `${this.width}px`,
      height: "0",
      visibility: "hidden",
    })
    lockStyle(iframe, {
      display: "block",
      width: "100%",
      height: "100%",
      // Chrome paints an opaque backdrop behind a frame whose color scheme differs from its
      // element's, and the frame's prefers-color-scheme follows this value.
      "color-scheme": this.scheme(),
    })
    iframe.setAttribute("allowtransparency", "true")
    iframe.title = FRAME_TITLES[this.page][this.language()]
    iframe.addEventListener("load", () => {
      if (this.ui?.iframe !== iframe) return
      this.loaded = true
      this.post(iframe, { keywardOverlay: token })
      if (this.query || this.requested) this.postQuery()
      this.postMenuHeightLimit()
      this.handOverFocus()
    })
    const ui: IframeUi = { wrapper, iframe }
    this.wrappers.add(wrapper)
    this.anchor.append(wrapper)
    promotePopover(wrapper)
    this.ui = ui
    this.guard(ui)
  }

  /**
   * Moves the focus into the frame and tells it, with the session token, to select its first item,
   * as soon as the frame shows.
   */
  focusFirst(): void {
    if (!this.ui) return
    this.pendingFocus = true
    this.handOverFocus()
  }

  /**
   * Hands a pending focus to the frame once it has loaded and shows; a frame the wrapper still
   * hides at height 0 cannot take the focus.
   */
  private handOverFocus(): void {
    const iframe = this.ui?.iframe
    const frameShows = this.loaded && this.height > 0
    if (!iframe || !this.pendingFocus || !frameShows) return
    this.pendingFocus = false
    // The wrapper is in view already, so the page must not scroll for it.
    iframe.focus({ preventScroll: true })
    this.post(iframe, { keywardOverlayFocus: this.token })
  }

  /** Tells the frame what to filter its list by; it reports a height of 0 when nothing matches. */
  setQuery(query: string): void {
    if (query === this.query) return
    this.query = query
    // The user typed on in the field, so a focus asked for before the frame showed no longer applies.
    this.pendingFocus = false
    if (this.loaded) this.postQuery()
  }

  private postQuery(): void {
    this.post(this.iframe, {
      keywardOverlayQuery: {
        token: this.token,
        query: this.query,
        requested: this.requested,
      },
    })
  }

  requestMenu(): void {
    this.requested = true
    this.query = ""
    if (this.loaded) this.postQuery()
  }

  get hasQuery(): boolean {
    return this.query !== ""
  }

  get visible(): boolean {
    return this.height > 0
  }

  /** Whether a node is the overlay's wrapper or inside it. */
  owns(node: Node): boolean {
    for (let current: Node | null = node; current; current = current.parentNode)
      if (this.wrappers.has(current)) return true
    return false
  }

  hide(): void {
    this.observer?.disconnect()
    this.observer = null
    cancelAnimationFrame(this.watchFrame)
    this.watchFrame = 0
    this.loaded = false
    this.pendingFocus = false
    this.ui?.wrapper.remove()
    this.ui = null
  }

  /** Takes the height the frame reports; an overlay beside a field is placed for it first. */
  resize(height: number, field?: HTMLElement | null): void {
    this.height = Math.max(0, Math.min(height, MAX_HEIGHT))
    // Grown where it was, it could lengthen the page, whose scrollbar then shifts the field.
    if (field) this.placeBelow(field)
    // The frame resets its own visibility to visible, so only a height of 0 keeps a frame with
    // nothing to show from covering the page.
    this.setWrapper({
      height: this.height ? `${this.height + SHADOW_MARGIN * 2}px` : "0",
      visibility: this.height ? "visible" : "hidden",
    })
    this.handOverFocus()
  }

  private postMenuHeightLimit(): void {
    if (!this.loaded || this.menuHeightLimit === null) return
    this.post(this.iframe, {
      keywardMenuSize: { token: this.token, maxHeight: this.menuHeightLimit },
    })
  }

  /** Prefers the space below the field; if neither side fits, the menu scrolls on the roomier side. */
  placeBelow(field: HTMLElement): void {
    if (!this.ui) return
    const rect = field.getBoundingClientRect()
    const shadow = SHADOW_MARGIN * 2
    const cardWidth = Math.min(
      Math.max(rect.width, MENU_MIN_WIDTH),
      MENU_MAX_WIDTH,
    )
    this.width = Math.min(innerWidth, Math.round(cardWidth) + shadow)
    const inset = GAP - SHADOW_MARGIN
    const spaceBelow = Math.min(
      innerHeight,
      Math.floor(innerHeight - rect.bottom - inset),
    )
    const spaceAbove = Math.min(innerHeight, Math.floor(rect.top - inset))
    const available = Math.max(0, spaceBelow, spaceAbove)
    // Size the card from the host viewport, not the menu iframe it asks us to resize.
    const limit = Math.min(MAX_HEIGHT, Math.max(0, available - shadow))
    if (limit !== this.menuHeightLimit) {
      this.menuHeightLimit = limit
      this.postMenuHeightLimit()
    }
    const height = Math.min(this.height + shadow, available)
    const top =
      height <= spaceBelow
        ? Math.max(rect.bottom + inset, 0)
        : Math.min(rect.top - inset, innerHeight) - height
    const left = Math.min(
      Math.max(rect.left - SHADOW_MARGIN, 0),
      Math.max(innerWidth - this.width, 0),
    )
    const box = { left, top, width: this.width, height }
    this.setWrapper({
      ...placeBeside(field, box, this.ui.wrapper),
      width: `${this.width}px`,
      "max-height": `${available}px`,
    })
  }

  placeTopRight(): void {
    const inset = PROMPT_INSET - SHADOW_MARGIN
    this.setWrapper({
      top: `${inset}px`,
      right: `${inset}px`,
      // In a short window the prompt scrolls, and its lists open where all of them can be seen.
      "max-height": `calc(100vh - ${inset}px)`,
    })
  }

  private setWrapper(styles: Record<string, string>): void {
    if (!this.ui) return
    for (const [name, value] of Object.entries(styles)) {
      this.ui.wrapper.style.setProperty(name, value, "important")
    }
    this.expected = this.snapshot()
  }

  private snapshot(): string {
    const ui = this.ui
    if (!ui) return ""
    return [
      ui.wrapper.getAttribute("style"),
      ui.wrapper.getAttribute("class"),
      ui.wrapper.getAttribute("popover"),
      ui.iframe.getAttribute("style"),
      ui.iframe.getAttribute("src"),
      ui.wrapper.parentNode === this.anchor,
      ui.wrapper.isConnected,
      ui.iframe.parentNode === ui.wrapper,
    ].join("\n")
  }

  /** Closes the overlay when the page edits or moves its elements; reports moves to the frame. */
  private guard(ui: IframeUi): void {
    this.expected = this.snapshot()
    this.lastRect = ""
    // Until it loads, the frame holds an empty document of the page's origin, which must not get messages.
    let loaded = false
    ui.iframe.addEventListener("load", () => {
      loaded = true
    })
    this.observer = new MutationObserver(() => {
      if (this.ui === ui && this.snapshot() !== this.expected) this.onTampered()
    })
    this.observer.observe(ui.wrapper, {
      attributes: true,
      subtree: true,
      childList: true,
    })
    this.observer.observe(this.anchor, { childList: true })
    const watch = () => {
      if (this.ui !== ui) return
      if (!ui.wrapper.isConnected) {
        this.onTampered()
        return
      }
      this.onFrame?.()
      if (this.ui !== ui) return
      // A hidden menu can stay mounted while typing. Track removals, but leave
      // geometry to resize() until the frame has rows to display again.
      if (!this.visible) {
        this.lastRect = ""
        this.watchFrame = requestAnimationFrame(watch)
        return
      }
      const box = ui.iframe.getBoundingClientRect()
      // Height changes come only from the overlay's own resize; rounded position and width catch
      // real moves and zoom without resetting the click guard on sub-pixel layout jitter.
      const rect = `${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.width)}`
      if (loaded) {
        if (this.lastRect !== "" && rect !== this.lastRect) {
          this.post(ui.iframe, { keywardOverlayMoved: 1 })
        }
        this.lastRect = rect
      }
      this.watchFrame = requestAnimationFrame(watch)
    }
    this.watchFrame = requestAnimationFrame(watch)
  }
}

/** The login menu under a field. It closes on Escape and on a press outside it. */
export class InlineMenu {
  private readonly overlay: Overlay
  private field: HTMLInputElement | null = null
  /** Names the field, so that a copy the page puts in its place can be told. */
  private key: string | null = null
  /** The field of a menu that closed only because the focus or a press went elsewhere. */
  private left: {
    token: string
    field: HTMLInputElement
    value: string
  } | null = null
  private registrationValue = ""
  private suppressedField: HTMLInputElement | null = null
  private lastFieldRect = ""
  private frame = 0
  /** Marks the focus the menu hands back to its field from its cross-origin frame. */
  private readonly focusReturn = new FocusReturn()
  private focusOutTimer = 0

  constructor(
    ctx: ContentScriptContext,
    events: PageEvents,
    scheme: () => "light" | "dark",
    language: () => Language,
    private readonly onClosed: (token: string) => void,
    /** Elements of the extension in the page, such as the field icons, that do not close the menu. */
    private readonly isOwnElement: (target: EventTarget | null) => boolean,
    /** Told that the page replaced the field; returns whether the menu still serves the new one. */
    private readonly onFieldReplaced: (field: HTMLInputElement) => boolean,
  ) {
    this.overlay = new Overlay(
      ctx,
      "/inline-menu.html",
      () => this.close(),
      scheme,
      language,
      () => this.syncFieldPosition(),
    )
    const reposition = () => {
      if (!this.field || this.frame) return
      this.frame = requestAnimationFrame(() => {
        this.frame = 0
        if (this.field) this.placeForField(this.field)
      })
    }
    ctx.addEventListener(window, "scroll", reposition, {
      capture: true,
      passive: true,
    })
    ctx.addEventListener(window, "resize", reposition, { passive: true })
    events.on(
      "pointerdown",
      (event) => {
        if (
          this.field &&
          eventOrigin(event) !== this.field &&
          !this.isOwnElement(event.target)
        )
          this.leave()
      },
      { capture: true },
    )
    // Losing the focus to anything but the menu or Keyward's own elements closes the menu too. A
    // click outside the frame the field is in, as around a sign-in form in an iframe, reaches no
    // pointerdown here, and neither does the Tab key.
    events.on(
      "focusout",
      (event) => {
        const field = this.field
        if (!field || eventOrigin(event) !== field) return
        // The focus has moved on by the next task.
        clearTimeout(this.focusOutTimer)
        this.focusOutTimer = window.setTimeout(() => {
          this.focusOutTimer = 0
          if (this.field !== field) return
          // A page that renders the field again takes the focus from it by removing it.
          if (!field.isConnected && this.followReplacement()) return
          const active = deepActiveElement()
          const backInField = active === field && document.hasFocus()
          if (!backInField && !this.holdsFocus()) this.leave()
        })
      },
      { capture: true },
    )
    events.on(
      "keydown",
      (event) => {
        if (!this.field) return
        if (event.key === "Escape") {
          if (this.visible) {
            event.preventDefault()
            event.stopImmediatePropagation()
          }
          this.close(true)
        } else if (
          event.key === "ArrowDown" &&
          event.isTrusted &&
          !event.isComposing &&
          eventOrigin(event) === this.field &&
          this.visible
        ) {
          event.preventDefault()
          this.overlay.focusFirst()
        }
      },
      { capture: true },
    )
    ctx.onInvalidated(() => {
      cancelAnimationFrame(this.frame)
      this.frame = 0
      this.focusReturn.forget()
      clearTimeout(this.focusOutTimer)
      this.focusOutTimer = 0
      this.field = null
      this.left = null
      this.lastFieldRect = ""
      this.restoreAutocomplete()
      this.overlay.hide()
    })
  }

  matches(token: string) {
    return !!this.field && this.overlay.matches(token)
  }

  /**
   * The field that a fill chosen in the menu `token` names goes into, or null when it may not go
   * ahead any more. Touch ID takes the focus from the page, which can close the menu while its fill
   * waits; the fill goes on unless the user closed the menu, opened another or typed in the field
   * since.
   */
  fieldAwaitingFill(token: string): HTMLInputElement | null {
    if (this.matches(token)) return this.field
    const left = this.left
    const stillWaits =
      left !== null &&
      left.token === token &&
      left.field.isConnected &&
      left.field.value === left.value
    return stillWaits ? left.field : null
  }

  get openFor(): HTMLInputElement | null {
    return this.field
  }

  get visible(): boolean {
    return !!this.field && this.overlay.visible
  }

  /** Reuse the pending or hidden lookup on the first explicit request. */
  request(focus: boolean): void {
    if (!this.field) return
    if (!this.visible && !(focus && this.filtered)) this.overlay.requestMenu()
    if (focus) this.overlay.focusFirst()
  }

  owns(node: Node): boolean {
    return this.overlay.owns(node)
  }

  /** A delayed forwarding response must not replace edits made after opening. */
  get registrationUnchanged(): boolean {
    return this.field?.value === this.registrationValue
  }

  show(
    field: HTMLInputElement,
    token: string,
    query = "",
    registrationValue = "",
  ): void {
    this.registrationValue = registrationValue
    this.restoreAutocomplete()
    this.left = null
    this.field = field
    this.key = fieldKey(field)
    this.suppressAutocomplete(field)
    this.overlay.show(
      token,
      modalContainerOf(field) ?? document.documentElement,
    )
    this.overlay.setQuery(query)
    this.placeForField(field)
  }

  /** Narrows the open menu to the logins whose username matches `query`; empty lists them all. */
  filter(query: string): void {
    this.overlay.setQuery(query)
  }

  /** Whether the open menu lists only the logins matching what was typed. */
  get filtered(): boolean {
    return this.overlay.hasQuery
  }

  private placeForField(field: HTMLInputElement): void {
    this.lastFieldRect = rectKeyOf(field)
    this.overlay.placeBelow(field)
  }

  private syncFieldPosition(): void {
    const field = this.field
    if (!field) return
    if (!field.isConnected) {
      if (!this.followReplacement()) this.close()
      return
    }
    if (!this.visible) return
    const key = rectKeyOf(field)
    if (key !== this.lastFieldRect) {
      this.lastFieldRect = key
      this.overlay.placeBelow(field)
    }
  }

  /** Whether the focus is in the menu or on another element of the extension. */
  private holdsFocus(): boolean {
    const active = deepActiveElement()
    return (
      active !== null &&
      (this.overlay.owns(active) || this.isOwnElement(active))
    )
  }

  /**
   * Moves the menu to the copy of its field that a page rendering again puts in the same place,
   * unless the focus has gone on to another control.
   */
  private followReplacement(): boolean {
    if (this.key === null) return false
    const copies = deepInputs(document).filter(
      (input) => fieldKey(input) === this.key,
    )
    const [replacement] = copies
    if (
      !replacement ||
      copies.length > 1 ||
      rectKeyOf(replacement) !== this.lastFieldRect ||
      (focusIsElsewhere(replacement) && !this.holdsFocus())
    )
      return false
    const replaced = this.field
    this.restoreAutocomplete()
    // Set first: the scan that looks for the new field must find the menu open for it already.
    this.field = replacement
    if (!this.onFieldReplaced(replacement)) {
      this.field = replaced
      return false
    }
    if (this.visible) this.suppressAutocomplete(replacement)
    return true
  }

  private suppressAutocomplete(field: HTMLInputElement): void {
    this.suppressedField = field
    // Suppress the browser's own autocomplete dropdown while Keyward's menu is open.
    suppressFieldAutocomplete(field)
  }

  private restoreAutocomplete(): void {
    const field = this.suppressedField
    if (!field) return
    this.suppressedField = null
    restoreFieldAutocomplete(field)
  }

  resize(height: number): void {
    if (height === 0) this.restoreAutocomplete()
    else if (this.field && !this.suppressedField)
      this.suppressAutocomplete(this.field)
    this.overlay.resize(height, this.field)
  }

  focusField(): void {
    if (this.field) this.focusReturn.to(this.field)
  }

  /** Whether a focusin on `target` came from the menu handing the focus back. */
  isReturningFocus(target: EventTarget | null): boolean {
    return this.focusReturn.isReturning(target)
  }

  /** Closes the menu without withdrawing a fill that already waits for the system's confirmation. */
  private leave(): void {
    const field = this.field
    if (!field) return
    this.close()
    this.left = {
      token: this.overlay.sessionToken,
      field,
      value: field.value,
    }
  }

  close(focusField = false): void {
    if (!this.field) return
    const field = this.field
    this.field = null
    this.registrationValue = ""
    this.restoreAutocomplete()
    this.overlay.hide()
    if (focusField) this.focusReturn.to(field)
    this.onClosed(this.overlay.sessionToken)
  }
}

/** The prompt to save or update a login, at the top right of the top frame. */
export class SavePrompt {
  private readonly overlay: Overlay
  /** The page's element that last held the focus while the prompt was open. */
  private pageFocus: HTMLElement | SVGElement | null = null
  private readonly focusReturn = new FocusReturn()

  constructor(
    ctx: ContentScriptContext,
    scheme: () => "light" | "dark",
    language: () => Language,
  ) {
    this.overlay = new Overlay(
      ctx,
      "/save-prompt.html",
      () => this.close(),
      scheme,
      language,
    )
    ctx.addEventListener(
      window,
      "focusin",
      (event) => {
        if (!this.overlay.iframe) return
        const target = eventOrigin(event)
        if (target instanceof Node && this.owns(target)) return
        this.pageFocus = focusableOrNull(target)
      },
      { capture: true },
    )
  }

  show(token: string): void {
    this.overlay.show(token)
    this.overlay.placeTopRight()
    this.pageFocus = focusableOrNull(deepActiveElement())
  }

  /** Moves the focus into the prompt, if one is open. */
  focus(): void {
    this.overlay.focusFirst()
  }

  owns(node: Node): boolean {
    return this.overlay.owns(node)
  }

  /** Whether a focusin on `target` came from the prompt handing the focus back as it closed. */
  isReturningFocus(target: EventTarget | null): boolean {
    return this.focusReturn.isReturning(target)
  }

  resize(height: number): void {
    this.overlay.resize(height)
  }

  /**
   * Closes the prompt. When it holds the focus, the focus goes back to the page's element that last
   * had it, if that is still in the page, so that the keyboard carries on from there; focus the
   * user has put elsewhere stays where it is.
   */
  close(): void {
    const iframe = this.overlay.iframe
    const returnTo = this.pageFocus
    this.pageFocus = null
    const holdsFocus = iframe !== null && document.activeElement === iframe
    if (holdsFocus && returnTo?.isConnected) this.focusReturn.to(returnTo)
    this.overlay.hide()
  }
}

/** The element to give the focus back to, if it is one; the body holds no place in the page. */
function focusableOrNull(
  target: EventTarget | null,
): HTMLElement | SVGElement | null {
  const isElement =
    target instanceof HTMLElement || target instanceof SVGElement
  if (!isElement || target === document.body) return null
  return target
}
