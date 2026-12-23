import {
  type ContentConfig,
  type ContentMessage,
  callBackground,
  type FieldInfo,
  isContentMessage,
} from "@/background/api"
import { watchCodeImages } from "@/content/code-scan"
import { ContentConfiguration, isSameConfig } from "@/content/content-config"
import { deepActiveElement, eventOrigin } from "@/content/deep-dom"
import {
  isContextAlive,
  listenToExtension,
  notifyBackground,
} from "@/content/extension-messages"
import { FieldActions } from "@/content/field-actions"
import {
  allFoundFields,
  registrationKind,
  registrationRules,
} from "@/content/field-finder"
import { hasPasswordType } from "@/content/field-hints"
import { loadFieldRoles } from "@/content/field-roles"
import { FieldTracker } from "@/content/field-tracker"
import { elementIdentifierOf } from "@/content/fill-dom"
import { FillHandlers } from "@/content/fill-handlers"
import { FieldIcons } from "@/content/icons"
import {
  inputEffect,
  menuRequestOf,
  opensMenuByItself,
  opensMenuOnKey,
  runsOwnSuggestions,
} from "@/content/menu-decisions"
import { InlineMenu, SavePrompt } from "@/content/overlays"
import { PageEvents } from "@/content/page-events"
import { PasskeySteering } from "@/content/passkey-steering"
import { setFieldFixesDisabled } from "@/content/site-fixes"
import { watchForSignIn, watchSubmissions } from "@/content/submit"
import type { FieldRules } from "@/lib/password-rules"
import { isDarkTheme } from "@/lib/theme"

export default defineContentScript({
  matches: ["http://*/*", "https://*/*"],
  allFrames: true,
  runAt: "document_idle",
  async main(ctx) {
    const isTop = window === window.top
    const configuration = new ContentConfiguration(ctx, applyConfig)
    const colorScheme = () =>
      isDarkTheme(configuration.current.theme) ? "dark" : "light"
    const language = () => configuration.current.language
    const savePrompt = isTop ? new SavePrompt(ctx, colorScheme, language) : null

    const events = new PageEvents(ctx)
    const menu = new InlineMenu(
      ctx,
      events,
      colorScheme,
      language,
      (token) => {
        icons?.setExpanded(null)
        notifyBackground("content.closeMenu", { token })
      },
      (target) => icons?.owns(target) ?? false,
      (field) => {
        fields.scan()
        if (!fields.has(field)) return false
        lastMenuField = field
        icons?.setExpanded(field)
        return true
      },
    )
    // Most frames have no login fields. Only create the icon host and its event listeners on demand.
    let icons: FieldIcons | undefined
    function updateIcons(inputs: HTMLInputElement[]) {
      if (!icons && inputs.length) {
        icons = new FieldIcons(ctx, events, (field) => void openMenu(field))
        icons.setLanguage(language())
      }
      icons?.update(inputs)
    }
    const isKeywardNode = (node: Node) =>
      icons?.owns(node) || menu.owns(node) || (savePrompt?.owns(node) ?? false)
    const fields = new FieldTracker(ctx, {
      isKeywardNode,
      askCodes: () =>
        configuration.whileCurrent(
          callBackground("content.hasCodes", null).catch(() => false),
        ),
      onScan: (found) => {
        const all = allFoundFields(found)
        events.watchFields(all)
        updateIcons(configuration.current.menuTrigger === "off" ? [] : all)
        steerPasskeys()
        openForEarlyFocus()
      },
    })
    const passkeys = new PasskeySteering(ctx, {
      // An open menu learned about the request when it opened, so it opens again to match.
      onWaitingChange: () => {
        const field = menu.openFor
        if (field && fields.isLogin(field)) {
          const wasFiltered = menu.filtered
          menu.close()
          void openMenu(field, wasFiltered)
        }
      },
    })
    /** Configures conditional menu steering and modal Bitwarden passkey interception. */
    const steerPasskeys = () => {
      const { active, takeOverPasskeys, bitwardenPasskeys } =
        configuration.current
      passkeys.configure({
        holdConditional: active && takeOverPasskeys && fields.login.length > 0,
        interceptModal: active && bitwardenPasskeys,
      })
    }

    /**
     * A field that got the focus before it could open the menu: the page focused it as it loaded,
     * before this script ran or had its configuration, or before a scan found it. The next scan
     * that finds it opens the menu, as the focus would have.
     */
    let focusedEarly: HTMLInputElement | null = null

    let lastMenuField: HTMLInputElement | null = null
    let lastContextTarget: Element | null = null
    const fills = new FillHandlers(
      menu,
      fields,
      () => lastMenuField,
      isKeywardNode,
    )
    const fieldActions = new FieldActions(fills, fields, menu, language)
    /**
     * Counts calls to open the menu. Only the latest may show it: the background keeps the token of
     * the latest session only, and showing an earlier one would move the focus back to a field
     * the user has left.
     */
    let menuOpenings = 0
    let openingField: HTMLInputElement | null = null

    /** Cancels pending openings before hiding the menu, so delayed replies cannot show it again. */
    function cancelPendingMenu(): void {
      ++menuOpenings
      openingField = null
      menu.close()
    }

    function isMenuOpenOrOpening(field: HTMLInputElement): boolean {
      return menu.openFor === field || openingField === field
    }

    function requestForField(field: HTMLInputElement) {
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

    /**
     * Opens the menu under `field`, or closes it when it is already there. With `filterByValue`,
     * as when the user types, it lists only the logins whose username matches what the field holds
     * once the menu shows.
     */
    async function openMenu(
      field: HTMLInputElement,
      filterByValue = false,
    ): Promise<void> {
      if (!isContextAlive(ctx)) return
      const wasOpen = menu.openFor === field
      cancelPendingMenu()
      if (wasOpen) return
      const opening = menuOpenings
      lastMenuField = field
      openingField = field
      const request = requestForField(field)
      const registrationValue = request.signupField ? field.value : ""
      const session = await callBackground("content.openMenu", request).catch(
        () => null,
      )
      if (opening !== menuOpenings) return
      if (openingField === field) openingField = null
      if (!session || !isContextAlive(ctx)) return
      // The page may have stopped offering logins while the session was requested.
      if (!configuration.current.active || !fields.has(field)) return
      showMenuFor(field, session.token, filterByValue, registrationValue)
    }

    function showMenuFor(
      field: HTMLInputElement,
      token: string,
      filterByValue: boolean,
      registrationValue: string,
    ) {
      icons?.setExpanded(field)
      menu.show(
        field,
        token,
        filterByValue ? field.value : "",
        registrationValue,
      )
      // Keeps the keyboard path open: ArrowDown in the field moves into the menu.
      if (deepActiveElement() !== field) field.focus({ preventScroll: true })
    }

    /**
     * Whether the focus on a field opens its menu. Only an empty field's does; a filled one, as
     * after a fill when the focus comes back from the menu's frame, opens it from its icon.
     */
    function opensOnFocus(field: HTMLInputElement): boolean {
      return !field.value && opensByItself(field)
    }

    /** Whether the menu may open without a click on the icon, as the settings allow. */
    function opensByItself(field: HTMLInputElement): boolean {
      const { active, menuTrigger } = configuration.current
      return opensMenuByItself({
        active,
        menuTrigger,
        filling: fills.filling,
        tracked: fields.has(field),
        menuOpen: isMenuOpenOrOpening(field),
      })
    }

    /**
     * Whether typing into a field filters its menu: a login's username field does. A password or
     * code field closes the menu instead, since what the user types there names no login.
     */
    function filtersByTyping(field: HTMLInputElement): boolean {
      return fields.isLogin(field) && !hasPasswordType(field)
    }

    function openForEarlyFocus(): void {
      const field = focusedEarly
      if (!field || !fields.has(field)) return
      focusedEarly = null
      // A page in a background tab focuses its field again when the tab comes to the front.
      if (deepActiveElement() !== field || !document.hasFocus()) return
      if (opensOnFocus(field)) void openMenu(field)
    }

    function applyConfig(config: ContentConfig, previous: ContentConfig): void {
      const changed =
        config.fieldRoles !== previous.fieldRoles ||
        config.disableFieldFixes !== previous.disableFieldFixes
      if (changed || !previous.active) {
        loadFieldRoles(document, config.fieldRoles)
        setFieldFixesDisabled(document, !!config.disableFieldFixes)
      }
      icons?.setLanguage(config.language)
      if (config.menuTrigger === "off" || changed) menu.close()
      updateFields(config, previous)
      steerPasskeys()
    }

    /**
     * Follows a new configuration. One that comes back the same, as after every change of the
     * vaults, can only change whether the code fields count.
     */
    function updateFields(
      config: ContentConfig,
      previous: ContentConfig,
    ): void {
      if (isSameConfig(config, previous)) {
        fields.recheckCodes()
        return
      }
      fields.forgetCodes()
      if (config.active === previous.active) {
        if (config.active) fields.scan()
      } else if (config.active) {
        fields.start()
      } else {
        menu.close()
        fieldActions.capture(null)
        savePrompt?.close()
        fields.stop()
      }
    }

    listenToExtension(
      ctx,
      browser.runtime.onMessage,
      (
        message: unknown,
        sender: Browser.runtime.MessageSender,
        sendResponse: (response: unknown) => void,
      ) => {
        if (
          sender.id !== browser.runtime.id ||
          sender.tab ||
          !isContentMessage(message)
        )
          return false
        sendResponse(handle(message) ?? null)
        return false
      },
    )

    function handle(
      message: ContentMessage,
    ):
      | FieldInfo
      | FieldRules
      | ReturnType<FieldActions["handle"]>
      | string
      | boolean
      | null
      | undefined {
      switch (message.type) {
        case "config.changed":
          void configuration.load()
          return
        case "fill":
          expectSubmission()
          return (
            configuration.current.active &&
            message.origin === location.origin &&
            fieldActions.reportFill(fills.fill(message))
          )
        case "fillsPassword":
          return fills.fillsPassword()
        case "fillCode":
          if (configuration.current.active && fills.fillCode(message) === false)
            fieldActions.reportFill(false)
          return
        case "fillRegistrationField":
          return (
            configuration.current.active && fills.fillRegistrationField(message)
          )
        case "fillNew":
          return (
            configuration.current.active &&
            message.origin === location.origin &&
            fieldActions.reportFill(fills.fillNew(message))
          )
        case "newPasswordRules":
          return fills.newPasswordRules()
        case "inspectField":
        case "fieldRoleSaved":
        case "setFieldRole":
        case "cycleHint":
        case "fillField":
          return configuration.current.active && fieldActions.handle(message)
        case "elementIdentifier":
          return elementIdentifierOf(lastContextTarget ?? deepActiveElement())
        case "usePasskey":
          passkeys.use()
          return
        case "resolvePasskey":
          passkeys.resolveConditional(message.credential)
          return
        case "menu.resize":
          if (menu.matches(message.token)) menu.resize(message.height)
          return
        case "menu.close":
          if (menu.matches(message.token)) menu.close(message.focusField)
          return
        case "menu.focusField":
          if (menu.matches(message.token)) menu.focusField()
          return
        case "prompt.show":
          savePrompt?.show(message.token)
          return
        case "prompt.resize":
          savePrompt?.resize(message.height)
          return
        case "prompt.close":
          savePrompt?.close()
          return
        case "prompt.focus":
          savePrompt?.focus()
          return
        case "fieldInfo": {
          const focused = deepActiveElement()
          return {
            hasField: fields.login.length > 0,
            fillsPassword: fields.login.length > 0 && fills.fillsPassword(),
            focused:
              focused instanceof HTMLInputElement && fields.isLogin(focused),
          }
        }
      }
    }

    const expectSubmission = watchForSignIn(
      events,
      () =>
        configuration.current.active &&
        fields.login.length + fields.newPassword.length > 0,
      () => notifyBackground("content.expectSubmission", null),
    )

    const focused = deepActiveElement()
    if (focused instanceof HTMLInputElement) focusedEarly = focused
    events.on(
      "contextmenu",
      (event) => {
        const target = eventOrigin(event)
        if (event.isTrusted) fieldActions.capture(target)
        lastContextTarget = target instanceof Element ? target : null
      },
      { capture: true },
    )
    events.on("focusin", (event) => {
      if (!event.isTrusted || !isContextAlive(ctx)) return
      const target = eventOrigin(event)
      focusedEarly = null
      const handedBack =
        menu.isReturningFocus(target) ||
        savePrompt?.isReturningFocus(target) === true
      if (!(target instanceof HTMLInputElement) || handedBack) return
      if (fields.has(target)) {
        if (opensOnFocus(target)) void openMenu(target)
        return
      }
      // A page can reveal a field in ways no observed change shows, as through a sibling's class.
      focusedEarly = target
      fields.requestScan()
    })
    events.on("click", (event) => {
      if (!event.isTrusted || !isContextAlive(ctx)) return
      const target = eventOrigin(event)
      if (!(target instanceof HTMLInputElement)) return
      if (deepActiveElement() === target && opensOnFocus(target))
        void openMenu(target)
    })
    events.on(
      "keydown",
      (event) => {
        if (!isContextAlive(ctx)) return
        const target = eventOrigin(event)
        if (!(target instanceof HTMLInputElement)) return
        const { active, menuTrigger } = configuration.current
        const opens = opensMenuOnKey(event, {
          offersLogins: active && !fills.filling && fields.has(target),
          menuOpen: isMenuOpenOrOpening(target),
          menuTrigger,
          ownSuggestions: runsOwnSuggestions(target),
        })
        if (!opens) return
        event.preventDefault()
        void openMenu(target).then(() => {
          if (menu.openFor === target) menu.focusFirst()
        })
      },
      { capture: true },
    )
    events.on("input", (event) => {
      if (fills.filling || !isContextAlive(ctx)) return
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
        void openMenu(target)
        return
      }
      const effect = inputEffect({
        trusted: event.isTrusted,
        filtersByTyping: filtersByTyping(target),
        menuOpen: menu.openFor === target,
        hasValue: target.value !== "",
        opensByItself: opensByItself(target),
      })
      switch (effect) {
        case "filter":
          menu.filter(target.value)
          return
        case "openFiltered":
          void openMenu(target, true)
          return
        case "open":
          void openMenu(target)
          return
        case "close":
          cancelPendingMenu()
          return
      }
    })

    await configuration.load()
    if (isTop) notifyBackground("content.ready", null)

    watchCodeImages(
      ctx,
      () => configuration.current.active && configuration.current.scanCodes,
      (candidate) => callBackground("content.codeCandidate", candidate ?? {}),
    )

    watchSubmissions(
      ctx,
      events,
      () => configuration.current.active,
      (credentials) => {
        cancelPendingMenu()
        notifyBackground("content.submitted", credentials)
      },
    )
  },
})
