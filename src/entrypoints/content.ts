import { dequal } from "dequal/lite"
import {
  type ContentConfig,
  type ContentHandlers,
  callBackground,
  handleContentMessage,
  isContentMessage,
} from "@/background/api"
import type { FillFeedback } from "@/background/api/content"
import { watchCodeImages } from "@/content/code-scan"
import { ContentConfiguration } from "@/content/content-config"
import { deepActiveElement, eventOrigin } from "@/content/deep-dom"
import {
  listenToExtension,
  notifyBackground,
} from "@/content/extension-messages"
import { type FieldAction, FieldActions } from "@/content/field-actions"
import { allFoundFields } from "@/content/field-finder"
import { loadFieldRoles } from "@/content/field-roles"
import { FieldTracker } from "@/content/field-tracker"
import { elementIdentifierOf } from "@/content/fill-dom"
import { FillHandlers } from "@/content/fill-handlers"
import { FieldIcons } from "@/content/icons"
import { LoginHint } from "@/content/login-hint"
import { MenuController } from "@/content/menu-controller"
import { InlineMenu, SavePrompt } from "@/content/overlays"
import { PageEvents } from "@/content/page-events"
import { PanelButton } from "@/content/panel-button"
import { PasskeySteering } from "@/content/passkey-steering"
import { setFieldFixesDisabled } from "@/content/site-fixes"
import { watchForSignIn, watchSubmissions } from "@/content/submit"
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
    let panelButton: PanelButton | undefined
    if (isTop) ctx.onInvalidated(() => panelButton?.host.remove())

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
      (field) => controller.followReplacement(field),
    )
    // Most frames have no login fields. Only create the icon host and its event listeners on demand.
    let icons: FieldIcons | undefined
    function updateIcons(inputs: HTMLInputElement[]) {
      if (!icons && inputs.length) {
        icons = new FieldIcons(ctx, events, (field) => {
          controller.request(field, "icon")
        })
        icons.setLanguage(language())
      }
      icons?.update(inputs)
    }
    const isKeywardNode = (node: Node) =>
      node === panelButton?.host ||
      icons?.owns(node) ||
      menu.owns(node) ||
      (savePrompt?.owns(node) ?? false)
    const fields = new FieldTracker(ctx, {
      isKeywardNode,
      askCodes: () =>
        configuration.whileCurrent(
          callBackground("content.hasCodes", null).catch(() => false),
        ),
      onScan: (found) => {
        hint?.fieldsChanged()
        const all = allFoundFields(found)
        events.watchFields(all)
        updateIcons(configuration.current.menuTrigger === "off" ? [] : all)
        steerPasskeys()
        controller.afterScan()
      },
    })
    const hint = isTop ? new LoginHint(ctx, () => fields.login) : null
    const passkeys = new PasskeySteering(ctx, {
      // An open menu learned about the request when it opened, so it opens again to match.
      onWaitingChange: () => controller.reopen(),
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

    let lastContextTarget: Element | null = null
    const fills = new FillHandlers(
      menu,
      fields,
      () => controller.lastField,
      isKeywardNode,
    )
    const fieldActions = new FieldActions(fills, fields, menu, language)
    const controller = new MenuController(ctx, {
      menu,
      fields,
      fills,
      passkeys,
      configuration,
      icons: () => icons,
      isReturningFocus: (target) =>
        menu.isReturningFocus(target) ||
        savePrompt?.isReturningFocus(target) === true,
    })

    function applyConfig(config: ContentConfig, previous: ContentConfig): void {
      if (isTop && config.panelButton) {
        if (panelButton) panelButton.update(config.panelButton, config.language)
        else panelButton = new PanelButton(config.panelButton, config.language)
      } else if (panelButton) {
        panelButton.host.remove()
        panelButton = undefined
      }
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
      hint?.configure(config)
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
      if (dequal(config, previous)) {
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

    function fieldAction<M extends FieldAction>(message: M) {
      return configuration.current.active && fieldActions.handle(message)
    }

    const handlers: ContentHandlers = {
      "panel.changed"(state) {
        panelButton?.setState(state)
      },
      "config.changed"() {
        void configuration.load()
      },
      fill(message) {
        expectSubmission()
        const feedback: FillFeedback | undefined = message.diagnose
          ? {}
          : undefined
        if (!configuration.current.active)
          return feedback ? { filled: false, fillOutcome: "inactive" } : false
        if (message.origin !== location.origin)
          return feedback
            ? { filled: false, fillOutcome: "originChanged" }
            : false
        const filled = fieldActions.reportFill(fills.fill(message, feedback))
        return feedback ? { filled, ...feedback } : filled
      },
      fillsPassword: () => fills.fillsPassword(),
      fillCode(message) {
        if (configuration.current.active && fills.fillCode(message) === false)
          fieldActions.reportFill(false)
      },
      fillRegistrationField: (message) =>
        configuration.current.active && fills.fillRegistrationField(message),
      fillNew: (message) =>
        configuration.current.active &&
        message.origin === location.origin &&
        fieldActions.reportFill(fills.fillNew(message)),
      newPasswordRules: () => fills.newPasswordRules(),
      inspectField: fieldAction,
      fieldRoleSaved: fieldAction,
      setFieldRole: fieldAction,
      cycleHint: fieldAction,
      fillField: fieldAction,
      elementIdentifier: () =>
        elementIdentifierOf(lastContextTarget ?? deepActiveElement()),
      usePasskey() {
        hint?.choose("passkey")
        passkeys.use()
      },
      resolvePasskey(message) {
        hint?.choose("passkey")
        passkeys.resolveConditional(message.credential)
      },
      "menu.resize"(message) {
        if (!menu.matches(message.token)) return
        menu.resize(message.height)
        icons?.setExpanded(menu.visible ? menu.openFor : null)
      },
      "menu.close"(message) {
        if (menu.matches(message.token)) menu.close(message.focusField)
      },
      "menu.focusField"(message) {
        if (menu.matches(message.token)) menu.focusField()
      },
      "prompt.show"(message) {
        savePrompt?.show(message.token)
      },
      "prompt.resize"(message) {
        savePrompt?.resize(message.height)
      },
      "prompt.close"() {
        savePrompt?.close()
      },
      "prompt.focus"() {
        savePrompt?.focus()
      },
      fieldInfo() {
        const focused = deepActiveElement()
        const password = fields.login.length > 0 ? fills.passwordToFill() : null
        return {
          hasField: fields.login.length > 0,
          fillsPassword: password !== null,
          asksForPassword: password?.value === "",
          focused:
            focused instanceof HTMLInputElement && fields.isLogin(focused),
        }
      },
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
        sendResponse(handleContentMessage(handlers, message))
        return false
      },
    )

    const expectSubmission = watchForSignIn(
      events,
      () =>
        configuration.current.active &&
        fields.login.length + fields.newPassword.length > 0,
      () => notifyBackground("content.expectSubmission", null),
    )

    events.on(
      "contextmenu",
      (event) => {
        const target = eventOrigin(event)
        if (event.isTrusted) fieldActions.capture(target)
        lastContextTarget = target instanceof Element ? target : null
      },
      { capture: true },
    )
    controller.listen(events)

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
        controller.cancel()
        notifyBackground("content.submitted", credentials)
      },
    )
  },
})
