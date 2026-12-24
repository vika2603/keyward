import type { ContentScriptContext } from "wxt/utils/content-script-context"
import LOGO_SVG from "@/assets/icon.svg?raw"
import type { Language } from "@/lib/i18n/language"
import { deepActiveElement, markOwnHost, openDialogOf } from "./deep-dom"
import { isContextAlive } from "./extension-messages"
import { codeBoxes } from "./field-finder"
import { isVisible, rectKeyOf } from "./field-visibility"
import { boxAt, placeBeside } from "./overlay-placement"
import type { PageEvents } from "./page-events"
import { promotePopover, supportsPopover } from "./popover"

/** The icon's only text; kept here so the content script does not carry the whole catalog. */
const ICON_LABELS: Record<Language, string> = {
  "zh-CN": "打开密码菜单",
  en: "Open password menu",
}

const SIZE = 24
const INSET = 6
/** Narrower fields leave no room for both their text and the icon. */
const NARROW_WIDTH = SIZE * 3
const OUTSIDE_GAP = 6
/** Lower fields cannot hold the icon. */
const MIN_FIELD_HEIGHT = SIZE - 4
/** How many page controls over a field's end, such as a "show password" button, the icon moves past. */
const MAX_COVERS = 3
/** Room left between the icon and a page control over the field. */
const COVER_GAP = 4
/** How long a field must hold still before its icon stops following it every frame. */
const STILL_MS = 150
/** Just below the overlays' z-index, the highest there is, so an open menu covers the icons. */
const ICON_Z_INDEX = "2147483646"

/*
 * Plain px values: the icons sit in the page, where rem units and the page's own styles would
 * otherwise change their size. The closed shadow root keeps page styles and scripts away.
 */
const STYLE = `
:host { all: initial; }
button {
  all: initial;
  position: fixed;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
  width: ${SIZE}px;
  height: ${SIZE}px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #737373;
  opacity: 0.85;
  cursor: pointer;
}
button:hover, button[aria-expanded="true"] {
  background: color-mix(in srgb, currentColor 14%, transparent);
  opacity: 1;
}
`

const px = (value: string) => Number.parseFloat(value) || 0

/**
 * How far before the field's right edge the icon ends. A right padding wider than the left one is
 * room the page keeps for a control of its own, such as Apple's arrow button, which may take no
 * pointer events and so escape `coveringElement`; the icon ends where that room begins.
 */
function endInset(style: CSSStyleDeclaration): number {
  const paddingRight = px(style.paddingRight)
  return paddingRight > px(style.paddingLeft)
    ? Math.max(INSET, px(style.borderRightWidth) + paddingRight)
    : INSET
}

/**
 * The page element drawn over a point of the field, such as a "show password" button, taken at the
 * outermost ancestor that does not contain the field. Wide covers, such as floating labels laid
 * over the whole field, do not count.
 */
function coveringElement(
  field: HTMLInputElement,
  pointX: number,
  pointY: number,
  ignore: Element,
): Element | null {
  const root = field.getRootNode() as Document | ShadowRoot
  const fieldRect = field.getBoundingClientRect()
  for (const element of root.elementsFromPoint(pointX, pointY)) {
    if (element === field || element.contains(field)) return null
    if (element === ignore) continue
    let outer = element
    while (outer.parentElement && !outer.parentElement.contains(field))
      outer = outer.parentElement
    return outer.getBoundingClientRect().width < fieldRect.width / 2
      ? outer
      : null
  }
  return null
}

/**
 * The Keyward icon inside a login field, shown while the field has the focus or its menu is open;
 * activating it opens the menu for that field.
 */
export class FieldIcons {
  private readonly host: HTMLElement
  private readonly root: ShadowRoot
  private readonly icons = new Map<HTMLInputElement, HTMLButtonElement>()
  private frame = 0
  private followFrame = 0
  /** Where the active field was as its icon was placed last, and when it last moved. */
  private lastPlace = ""
  private movedAt = 0
  private refreshTimer = 0
  private expanded: HTMLInputElement | null = null
  private language: Language = "en"

  constructor(
    private readonly ctx: ContentScriptContext,
    events: PageEvents,
    private readonly onActivate: (field: HTMLInputElement) => void,
  ) {
    this.host = document.createElement("keyward-field-icons")
    if (supportsPopover(this.host)) this.host.setAttribute("popover", "manual")
    this.host.style.setProperty("all", "initial", "important")
    for (const [name, value] of Object.entries({
      // At the page's origin, from which the icons on the page count.
      position: "absolute",
      top: "0",
      left: "0",
      width: "0",
      height: "0",
      overflow: "visible",
      "z-index": ICON_Z_INDEX,
      display: "block",
    })) {
      this.host.style.setProperty(name, value, "important")
    }
    this.root = this.host.attachShadow({ mode: "closed" })
    markOwnHost(this.host)
    const style = document.createElement("style")
    style.textContent = STYLE
    this.root.append(style)

    const schedule = () => this.schedule()
    ctx.addEventListener(window, "scroll", schedule, {
      capture: true,
      passive: true,
    })
    ctx.addEventListener(window, "resize", schedule, { passive: true })
    events.on("focusin", schedule)
    events.on("focusout", schedule)
    ctx.onInvalidated(() => this.unmount())
  }

  private unmount(): void {
    cancelAnimationFrame(this.frame)
    this.frame = 0
    cancelAnimationFrame(this.followFrame)
    clearInterval(this.refreshTimer)
    this.refreshTimer = 0
    this.host.remove()
  }

  /** Shows icons for exactly these fields. */
  update(fields: HTMLInputElement[]): void {
    if (!isContextAlive(this.ctx)) return
    const wanted = new Set(fields)
    for (const [field, icon] of this.icons) {
      if (!wanted.has(field)) {
        icon.remove()
        this.icons.delete(field)
      }
    }
    for (const field of fields) {
      if (!this.icons.has(field)) this.icons.set(field, this.createIcon(field))
    }
    if (!this.icons.size) {
      this.unmount()
      return
    }
    if (!this.host.isConnected) {
      document.documentElement.append(this.host)
      promotePopover(this.host)
    }
    // Follow layout shifts that produce no scroll or resize, only while icons exist.
    if (!this.refreshTimer)
      this.refreshTimer = window.setInterval(() => this.schedule(), 1000)
    this.schedule()
  }

  setLanguage(language: Language): void {
    this.language = language
    for (const icon of this.icons.values())
      icon.setAttribute("aria-label", ICON_LABELS[language])
  }

  owns(target: EventTarget | null): boolean {
    return target === this.host
  }

  setExpanded(field: HTMLInputElement | null): void {
    this.expanded = field
    for (const [iconField, icon] of this.icons)
      icon.setAttribute("aria-expanded", String(iconField === field))
    // Mount/promote the icon host before InlineMenu.show() promotes its popover, so the menu
    // always sits above the icon host in the browser's top layer.
    if (field) this.mountHostFor(field)
    this.schedule()
  }

  private createIcon(field: HTMLInputElement): HTMLButtonElement {
    const icon = document.createElement("button")
    icon.type = "button"
    icon.title = "Keyward"
    icon.setAttribute("aria-label", ICON_LABELS[this.language])
    icon.setAttribute("aria-expanded", String(this.expanded === field))
    // Without a place yet it would show in the page's corner.
    icon.style.display = "none"
    icon.innerHTML = LOGO_SVG
    // Keeps the focus in the field while the icon is pressed.
    icon.addEventListener("mousedown", (event) => event.preventDefault())
    icon.addEventListener("click", (event) => {
      if (!event.isTrusted) return
      event.preventDefault()
      event.stopPropagation()
      this.onActivate(field)
    })
    this.root.append(icon)
    return icon
  }

  private schedule(): void {
    if (!this.icons.size || this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.position()
    })
  }

  /**
   * The right edge for the icon: inside the field, before the room its padding keeps for a page
   * control, and left of page controls drawn over its end.
   */
  private freeRight(
    field: HTMLInputElement,
    rect: DOMRect,
    style: CSSStyleDeclaration,
  ): number {
    let right = rect.right - endInset(style)
    const middleY = rect.top + rect.height / 2
    for (let step = 0; step < MAX_COVERS; step++) {
      const iconMiddleX = right - SIZE / 2
      if (iconMiddleX < rect.left + rect.width / 2) break
      const cover = coveringElement(field, iconMiddleX, middleY, this.host)
      if (!cover) break
      right = Math.min(right, cover.getBoundingClientRect().left) - COVER_GAP
    }
    return right
  }

  private mountHostFor(activeField: HTMLInputElement | null): void {
    if (!this.icons.size) return
    const target =
      (activeField ? openDialogOf(activeField) : null) ??
      document.documentElement
    if (this.host.parentElement !== target) target.append(this.host)
    promotePopover(this.host)
  }

  /** Shows the icon at the end of its field, or hides it while the field is hidden or off screen. */
  private place(field: HTMLInputElement, icon: HTMLButtonElement): void {
    // A code split over one-character boxes, or a field too narrow to share with the icon, gets
    // the icon just after it, so the icon never covers what is typed.
    const boxes = codeBoxes(field)
    const last = boxes[boxes.length - 1] ?? field
    const rect = last.getBoundingClientRect()
    const outside = boxes.length > 1 || rect.width < NARROW_WIDTH
    const isOnScreen =
      rect.bottom > 0 &&
      rect.top < innerHeight &&
      rect.right > 0 &&
      rect.left < innerWidth
    const shown =
      isVisible(field) && rect.height >= MIN_FIELD_HEIGHT && isOnScreen
    if (!shown) {
      icon.style.display = "none"
      return
    }
    const style = getComputedStyle(field)
    const left = outside
      ? Math.min(rect.right + OUTSIDE_GAP, innerWidth - SIZE)
      : this.freeRight(field, rect, style) - SIZE
    const top = rect.top + (rect.height - SIZE) / 2
    const box = { left, top, width: SIZE, height: SIZE }
    // The field's own text color keeps the icon readable on light and dark pages.
    icon.style.color = style.color
    Object.assign(icon.style, placeBeside(field, box, this.host))
    icon.style.translate = "none"
    // Shown only with its place set: measuring the page would lay it out in the corner first.
    icon.style.display = "flex"
  }

  private position(): void {
    if (!isContextAlive(this.ctx)) return
    const focusedField = deepActiveElement()
    const focusedIcon = this.root.activeElement
    const inUse = (field: HTMLInputElement, icon: HTMLButtonElement) =>
      field === focusedField || field === this.expanded || icon === focusedIcon
    const active = [...this.icons].find(([field, icon]) => inUse(field, icon))
    this.mountHostFor(active?.[0] ?? null)
    for (const [field, icon] of this.icons) {
      if (inUse(field, icon)) this.place(field, icon)
      else icon.style.display = "none"
    }
    cancelAnimationFrame(this.followFrame)
    if (active?.[1].style.display === "flex") this.follow(...active)
    else this.lastPlace = ""
  }

  /**
   * Keeps an icon just placed on a field that moves without a scroll or resize, as in a dialog
   * sliding in: while its menu is open, and otherwise until the field has held still for a moment.
   */
  private follow(field: HTMLInputElement, icon: HTMLButtonElement): void {
    const place = rectKeyOf(field)
    if (place !== this.lastPlace) this.movedAt = performance.now()
    this.lastPlace = place
    const isAtRest = () =>
      this.expanded !== field && performance.now() - this.movedAt >= STILL_MS
    if (isAtRest()) return
    const boxNow = () => boxAt(icon.style.position, field)
    const start = boxNow()
    let shift = "0px 0px"
    const check = () => {
      const rect = boxNow()
      if (!rect.width) {
        this.schedule()
        return
      }
      const right = rect.right - start.right
      const down = (rect.top + rect.bottom - start.top - start.bottom) / 2
      if (shift !== `${right}px ${down}px`) {
        shift = `${right}px ${down}px`
        icon.style.translate = shift
        this.movedAt = performance.now()
      }
      if (!isAtRest()) this.followFrame = requestAnimationFrame(check)
    }
    this.followFrame = requestAnimationFrame(check)
  }
}
