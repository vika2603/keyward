import type { ContentScriptContext } from "wxt/utils/content-script-context"
import { callBackground } from "@/background/api"
import type { ContentConfiguration } from "./content-config"
import {
  deepActiveElement,
  eventOrigin,
  focusIsElsewhere,
  focusTarget,
} from "./deep-dom"
import { isContextAlive } from "./extension-messages"
import { registrationKind, registrationRules } from "./field-finder"
import { hasPasswordType } from "./field-hints"
import type { FieldTracker } from "./field-tracker"
import { isVisible } from "./field-visibility"
import type { FillHandlers } from "./fill-handlers"
import type { FieldIcons } from "./icons"
import {
  inputEffect,
  menuRequestOf,
  opensMenuByItself,
  opensMenuOnKey,
  runsOwnSuggestions,
} from "./menu-decisions"
import type { InlineMenu } from "./overlays"
import type { PageEvents } from "./page-events"
import type { PasskeySteering } from "./passkey-steering"

/** The parts of the content script that opening a menu depends on. */
interface MenuSurroundings {
  menu: InlineMenu
  fields: FieldTracker
  fills: FillHandlers
  passkeys: PasskeySteering
  configuration: ContentConfiguration
  /** The field icons, made only once the page has a field. */
  icons: () => FieldIcons | undefined
  /** Whether a focus on `target` came from an overlay handing it back, which opens nothing. */
  isReturningFocus: (target: EventTarget | null) => boolean
}

/** How long a field the page focused is watched for being shown; a scan follows later anyway. */
const MAX_REVEAL_MS = 300

/** Decides when the menu opens, for which field and with what, and drops answers that come late. */
export class MenuController {
  /**
   * A field that got the focus before it could open the menu: the page focused it as it loaded,
   * before this script ran or had its configuration, or before a scan found it. The next scan
   * that finds it opens the menu, as the focus would have.
   */
  private focusedEarly: HTMLInputElement | null = null
  /** The field the menu was last opened for. */
  private last: HTMLInputElement | null = null
  /** Only the current request may show a menu. Edits can arrive before its token does. */
  private opening: {
    field: HTMLInputElement
    filterByValue: boolean
    requestedBy: "icon" | "keyboard" | null
  } | null = null
  /** What the field of the menu was when its menu was asked for, by `kindOf`. */
  private openedKind = ""

  constructor(
    private readonly ctx: ContentScriptContext,
    private readonly parts: MenuSurroundings,
  ) {}

  get lastField(): HTMLInputElement | null {
    return this.last
  }

  /** Cancels pending openings before hiding the menu, so delayed replies cannot show it again. */
  cancel(): void {
    this.opening = null
    this.parts.menu.close()
  }

  request(field: HTMLInputElement, source: "icon" | "keyboard"): void {
    const { menu } = this.parts
    if (menu.openFor === field) {
      if (source === "icon" && menu.visible) this.cancel()
      else menu.request(source === "keyboard")
    } else if (this.opening?.field === field) {
      this.opening.requestedBy = source
      if (source === "icon") this.opening.filterByValue = false
    } else {
      void this.open(field, false, source)
    }
  }

  /**
   * Opens the menu under `field`. With `filterByValue`,
   * as when the user types, it lists only the logins whose username matches what the field holds
   * once the menu shows.
   */
  private async open(
    field: HTMLInputElement,
    filterByValue = false,
    requestedBy: "icon" | "keyboard" | null = null,
  ): Promise<void> {
    const { menu, fields, configuration } = this.parts
    if (!isContextAlive(this.ctx)) return
    this.cancel()
    const opening = { field, filterByValue, requestedBy }
    this.opening = opening
    this.last = field
    this.openedKind = this.kindOf(field)
    const hadFocus = deepActiveElement() === field
    const request = this.requestFor(field)
    const registrationValue = request.signupField ? field.value : ""
    const session = await callBackground("content.openMenu", request).catch(
      () => null,
    )
    if (opening !== this.opening) return
    this.opening = null
    if (!session || !isContextAlive(this.ctx)) return
    if (hadFocus && focusIsElsewhere(field)) return
    // The page may have stopped offering logins while the session was requested.
    if (!configuration.current.active || !fields.has(field)) return
    this.show(field, session.token, opening.filterByValue, registrationValue)
    if (opening.requestedBy) menu.request(opening.requestedBy === "keyboard")
  }

  /** Opens a login's menu again, to match a passkey request that came or went since. */
  reopen(): void {
    const { menu, fields } = this.parts
    const field = menu.openFor
    if (field && fields.isLogin(field)) this.openAgain(field)
  }

  private openAgain(field: HTMLInputElement): void {
    void this.open(
      field,
      this.opening?.filterByValue ?? this.parts.menu.filtered,
      this.opening?.requestedBy,
    )
  }

  /** Follows the open menu to the copy of its field a page put in its place; false if it cannot. */
  followReplacement(field: HTMLInputElement): boolean {
    const { fields } = this.parts
    fields.scan()
    if (!fields.has(field)) return false
    this.last = field
    this.parts.icons()?.setExpanded(this.parts.menu.visible ? field : null)
    return true
  }

  /** Follows what a scan found of the focused field and of the one with the menu. */
  afterScan(): void {
    this.openForEarlyFocus()
    const { menu, fields } = this.parts
    const field = menu.openFor ?? this.opening?.field ?? null
    // A sign-up form rendered in steps can look like a sign-in's at first.
    const changedKind =
      field !== null &&
      fields.has(field) &&
      this.kindOf(field) !== this.openedKind
    if (changedKind) this.openAgain(field)
  }

  private openForEarlyFocus(): void {
    const field = this.focusedEarly
    if (!field || !this.parts.fields.has(field)) return
    this.focusedEarly = null
    // A page in a background tab focuses its field again when the tab comes to the front.
    if (deepActiveElement() !== field || !document.hasFocus()) return
    if (this.opensOnFocus(field)) void this.open(field)
  }

  /** Follows the user's focus, clicks, keys and typing from here on. */
  listen(events: PageEvents): void {
    const focused = deepActiveElement()
    if (focused instanceof HTMLInputElement) this.focusedEarly = focused
    events.on("focusin", (event) => this.onFocus(event))
    events.on("click", (event) => this.onClick(event))
    events.on("keydown", (event) => this.onKey(event), { capture: true })
    events.on("input", (event) => this.onInput(event))
  }

  private kindOf(field: HTMLInputElement): string {
    const { fields } = this.parts
    return [
      fields.isLogin(field),
      fields.isRegistration(field),
      fields.isNewPassword(field),
      fields.isCode(field),
    ].join()
  }

  private requestFor(field: HTMLInputElement) {
    const { fields, passkeys } = this.parts
    if (fields.isRegistration(field))
      return {
        kind: "login" as const,
        signupField: registrationKind(field),
      }
    return menuRequestOf(
      {
        isCode: fields.isCode(field),
        isLogin: fields.isLogin(field),
        isNewPassword: fields.isNewPassword(field),
      },
      { waiting: passkeys.waiting, request: passkeys.waitingRequest },
      () => registrationRules(field, fields.newPassword),
    )
  }

  private show(
    field: HTMLInputElement,
    token: string,
    filterByValue: boolean,
    registrationValue: string,
  ): void {
    this.parts.icons()?.setExpanded(field)
    this.parts.menu.show(
      field,
      token,
      filterByValue && this.filtersByTyping(field) ? field.value : "",
      registrationValue,
    )
    // Keeps the keyboard path open: ArrowDown in the field moves into the menu.
    if (deepActiveElement() !== field) field.focus({ preventScroll: true })
  }

  private isOpenOrOpening(field: HTMLInputElement): boolean {
    return this.parts.menu.openFor === field || this.opening?.field === field
  }

  /**
   * Whether the focus on a field opens its menu. Only an empty field's does; a filled one, as
   * after a fill when the focus comes back from the menu's frame, opens it from its icon.
   */
  private opensOnFocus(field: HTMLInputElement): boolean {
    return !field.value && this.opensByItself(field)
  }

  /** Whether the menu may open without a click on the icon, as the settings allow. */
  private opensByItself(field: HTMLInputElement): boolean {
    const { configuration, fills, fields } = this.parts
    const { active, menuTrigger } = configuration.current
    return opensMenuByItself({
      active,
      menuTrigger,
      filling: fills.filling,
      tracked: fields.has(field),
      menuOpen: this.isOpenOrOpening(field),
    })
  }

  /**
   * Whether typing into a field filters its menu: a login's username field does. A password or
   * code field closes the menu instead, since what the user types there names no login.
   */
  private filtersByTyping(field: HTMLInputElement): boolean {
    return this.parts.fields.isLogin(field) && !hasPasswordType(field)
  }

  private onFocus(event: FocusEvent): void {
    if (!event.isTrusted || !isContextAlive(this.ctx)) return
    const { fields, isReturningFocus } = this.parts
    const target = focusTarget(event)
    this.focusedEarly = null
    if (isReturningFocus(target) || !(target instanceof HTMLInputElement))
      return
    if (fields.has(target)) {
      if (this.opensOnFocus(target)) void this.open(target)
      return
    }
    this.focusedEarly = target
    if (fields.mayBecomeField(target)) this.scanOnceShown(target)
    // A page can also reveal a field in ways no observed change shows, as through a sibling's class.
    fields.requestScan()
  }

  /**
   * Scans as soon as `field` can be seen: a page that opens a form focuses its field at once, often
   * while the form still fades in.
   */
  private scanOnceShown(field: HTMLInputElement): void {
    const endsAt = performance.now() + MAX_REVEAL_MS
    const check = () => {
      if (this.focusedEarly !== field || !isContextAlive(this.ctx)) return
      if (isVisible(field)) this.parts.fields.scan()
      else if (performance.now() < endsAt) requestAnimationFrame(check)
    }
    setTimeout(check)
  }

  private onClick(event: MouseEvent): void {
    if (!event.isTrusted || !isContextAlive(this.ctx)) return
    const target = eventOrigin(event)
    if (!(target instanceof HTMLInputElement)) return
    if (deepActiveElement() === target && this.opensOnFocus(target))
      void this.open(target)
  }

  private onKey(event: KeyboardEvent): void {
    if (!isContextAlive(this.ctx)) return
    const { menu, fields, fills, configuration } = this.parts
    const target = eventOrigin(event)
    if (!(target instanceof HTMLInputElement)) return
    if (
      event.key === "Escape" &&
      event.isTrusted &&
      this.opening?.field === target
    ) {
      this.cancel()
      return
    }
    const { active, menuTrigger } = configuration.current
    const opens = opensMenuOnKey(event, {
      offersLogins: active && !fills.filling && fields.has(target),
      menuOpen: menu.openFor === target && (menu.visible || menu.filtered),
      menuTrigger,
      ownSuggestions: runsOwnSuggestions(target),
    })
    if (!opens) return
    event.preventDefault()
    this.request(target, "keyboard")
  }

  private onInput(event: Event): void {
    const { menu, fields, fills } = this.parts
    if (fills.filling || !isContextAlive(this.ctx)) return
    const target = eventOrigin(event)
    if (!(target instanceof HTMLInputElement)) return
    // Clearing a filled password with its menu open invalidates the previous actions.
    if (
      event.isTrusted &&
      !target.value &&
      menu.openFor === target &&
      fields.isNewPassword(target)
    ) {
      menu.close()
      void this.open(target)
      return
    }
    const effect = inputEffect({
      trusted: event.isTrusted,
      filtersByTyping: this.filtersByTyping(target),
      menuOpen: this.isOpenOrOpening(target),
      hasValue: target.value !== "",
      opensByItself: this.opensByItself(target),
    })
    switch (effect) {
      case "filter":
        if (this.opening?.field === target) {
          this.opening.filterByValue = true
          this.opening.requestedBy = null
        } else menu.filter(target.value)
        return
      case "openFiltered":
        void this.open(target, true)
        return
      case "open":
        void this.open(target)
        return
      case "close":
        this.cancel()
        return
    }
  }
}
