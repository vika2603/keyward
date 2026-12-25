import type { ContentScriptContext } from "wxt/utils/content-script-context"
import type { ContentConfig } from "@/background/api"
import { type LoginMethod, loginMethods } from "@/lib/login-method"
import { eventOrigin, markOwnHost } from "./deep-dom"
import { notifyBackground } from "./extension-messages"
import { hintPlacement } from "./login-hint-position"

const selector =
  'button,a[href],[role="button"],input[type="submit"],input[type="button"]'
const aliases = new Map<string, LoginMethod>([
  ...loginMethods.map((m) => [m.toLowerCase(), m] as const),
  ["通行密钥", "passkey"],
  ["通行密鑰", "passkey"],
  ["微信", "WeChat"],
  ["苹果", "Apple"],
  ["微软", "Microsoft"],
  ["谷歌", "Google"],
  ["单点登录", "SSO"],
  ["企业sso", "SSO"],
])

// Only explicit login actions qualify. Never read text fields, URLs, or OAuth parameters.
export function methodOf(
  control: Element,
  passwordForm: boolean,
): LoginMethod | null {
  if (
    control instanceof HTMLInputElement &&
    control.type !== "submit" &&
    control.type !== "button"
  )
    return null
  const label = (
    control.getAttribute("aria-label") ||
    (control instanceof HTMLInputElement
      ? control.value
      : control.textContent) ||
    ""
  )
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
  if (!label || label.length > 90) return null
  if (
    passwordForm &&
    /^(?:sign ?in|log ?in|登录|登入|登錄|continue|继续)$/.test(label)
  )
    return "password"
  const provider =
    label.match(
      /^(?:continue|sign ?in|log ?in|authenticate) (?:with|using|via) (?:a |your )?([a-z]+)(?: account| id)?$/,
    )?.[1] ??
    label
      .replace(/\s/g, "")
      .match(
        /^(?:使用|通过|用)?([a-z]+|微信|谷歌|苹果|微软|通行密钥|通行密鑰|企业sso|单点登录)(?:账号|帐号|账户|id)?(?:登录|登入|登錄|继续|繼續)$/,
      )?.[1]
  if (!provider) return null
  const method = aliases.get(provider)
  return method === "password" && !passwordForm ? null : (method ?? null)
}

export class LoginHint {
  private config?: ContentConfig
  private target?: Element
  private host?: HTMLElement
  private observer?: MutationObserver
  private frame = 0
  private resize = new ResizeObserver(() => this.position())
  constructor(
    ctx: ContentScriptContext,
    private readonly fields: () => readonly HTMLInputElement[],
  ) {
    ctx.addEventListener(
      document,
      "click",
      (event) => {
        if (
          !(event instanceof MouseEvent) ||
          !event.isTrusted ||
          event.button !== 0 ||
          !this.enabled()
        )
          return
        const node = eventOrigin(event)
        const control = node instanceof Element && node.closest(selector)
        if (!control || control.matches(':disabled,[aria-disabled="true"]'))
          return
        const method = methodOf(control, this.passwordForm(control))
        if (method) this.choose(method)
      },
      true,
    )
    ctx.addEventListener(
      document,
      "submit",
      (event) => {
        if (
          !(event instanceof SubmitEvent) ||
          !event.isTrusted ||
          !(event.target instanceof HTMLFormElement) ||
          !this.enabled()
        )
          return
        const form = event.target
        if (event.submitter && methodOf(event.submitter, false)) return
        if (
          this.fields().some(
            (input) => input.form === form && input.type === "password",
          )
        )
          this.choose("password")
      },
      true,
    )
    ctx.onInvalidated(() => this.stop())
  }
  private passwordForm(control: Element) {
    const form =
      control instanceof HTMLButtonElement ||
      control instanceof HTMLInputElement
        ? control.form
        : control.closest("form")
    return (
      !!form &&
      this.fields().some(
        (input) => input.form === form && input.type === "password",
      )
    )
  }
  private enabled() {
    return (
      this.config?.active &&
      !!this.config.loginHintPosition &&
      this.config.loginHint !== "off" &&
      !this.config.loginHint?.pinned
    )
  }
  choose(method: LoginMethod) {
    if (!this.enabled()) return
    notifyBackground("content.loginChoice", { method })
  }
  configure(config: ContentConfig) {
    if (
      this.config?.active === config.active &&
      this.config.language === config.language &&
      this.config.theme === config.theme &&
      this.config.loginHintPosition === config.loginHintPosition &&
      JSON.stringify(this.config.loginHint) === JSON.stringify(config.loginHint)
    )
      return
    this.config = config
    this.stop()
    if (
      !config.active ||
      !config.loginHintPosition ||
      !config.loginHint ||
      config.loginHint === "off"
    )
      return
    this.observer = new MutationObserver((records) => {
      if (this.target && !this.target.isConnected) return this.schedule()
      if (records.every((record) => record.target === this.host)) return
      for (const record of records) {
        if (record.target === this.host) continue
        if (
          record.attributeName === "class" ||
          record.attributeName === "style"
        )
          continue
        const element =
          record.target instanceof Element
            ? record.target
            : record.target.parentElement
        if (
          element?.closest(selector) ||
          (record.type === "attributes" && element?.querySelector(selector))
        )
          return this.schedule()
        for (const node of [...record.addedNodes, ...record.removedNodes]) {
          if (
            node instanceof Element &&
            (node.matches(selector) || node.querySelector(selector))
          )
            return this.schedule()
        }
      }
      if (this.target) this.queuePosition()
    })
    this.observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: [
        "class",
        "style",
        "hidden",
        "aria-label",
        "disabled",
        "aria-disabled",
        "aria-hidden",
      ],
    })
    this.schedule()
  }
  fieldsChanged() {
    if (
      this.config?.loginHint &&
      this.config.loginHint !== "off" &&
      this.config.loginHint.method === "password"
    )
      this.schedule()
  }
  private schedule = () => {
    if (!this.frame)
      this.frame = requestAnimationFrame(() => {
        this.frame = 0
        this.scan()
      })
  }
  private scan() {
    const hint = this.config?.loginHint
    if (!hint || hint === "off") return
    let match: Element | undefined
    for (const control of document.querySelectorAll(selector)) {
      if (
        methodOf(
          control,
          hint.method === "password" && this.passwordForm(control),
        ) !== hint.method ||
        control.matches(':disabled,[aria-disabled="true"]') ||
        !control.getClientRects().length
      )
        continue
      if (match) {
        this.hide()
        return
      }
      match = control
    }
    if (!match) {
      this.hide()
      return
    }
    if (match === this.target && this.host?.isConnected) {
      this.position()
      return
    }
    this.hide()
    this.target = match
    const host = document.createElement("keyward-login-hint")
    markOwnHost(host)
    host.style.cssText =
      "all:initial!important;position:fixed!important;pointer-events:none!important;z-index:2147483600!important"
    const badge = document.createElement("span")
    const zh = this.config?.language === "zh-CN"
    const labels = zh
      ? { recent: "上次使用", pinned: "首选" }
      : { recent: "Last used", pinned: "Preferred" }
    badge.textContent = hint.pinned ? labels.pinned : labels.recent
    badge.style.cssText =
      "display:block;white-space:nowrap;font:600 11px/15px system-ui,sans-serif;border:1px solid;border-radius:999px;padding:0 6px;pointer-events:none"
    // Let the browser repaint the closed shadow tree on a system theme change,
    // even when the page itself has a fixed background or color scheme.
    const theme = this.config?.theme ?? "system"
    badge.style.colorScheme = theme === "system" ? "light dark" : theme
    badge.style.color = "light-dark(#a83f16,#f9a07b)"
    badge.style.backgroundColor = "light-dark(#fff3ec,#382923)"
    badge.style.borderColor = "light-dark(#f2cdbb,#734631)"
    host.attachShadow({ mode: "closed" }).append(badge)
    this.host = host
    document.documentElement.append(host)
    this.resize.observe(match)
    this.resize.observe(document.documentElement)
    window.addEventListener("scroll", this.queuePosition, true)
    window.addEventListener("resize", this.queuePosition)
    this.position()
  }
  private positionFrame = 0
  private queuePosition = () => {
    if (!this.positionFrame)
      this.positionFrame = requestAnimationFrame(() => {
        this.positionFrame = 0
        this.position()
      })
  }
  private position = () => {
    const host = this.host,
      target = this.target
    if (!host || !target) return
    const preferred = this.config?.loginHintPosition
    const placement = preferred && hintPlacement(target, host, preferred)
    host.style.setProperty(
      "visibility",
      placement ? "visible" : "hidden",
      "important",
    )
    if (!placement) return
    host.style.setProperty("top", `${placement.y}px`, "important")
    host.style.setProperty("left", `${placement.x}px`, "important")
  }
  private hide() {
    cancelAnimationFrame(this.positionFrame)
    this.positionFrame = 0
    this.host?.remove()
    this.host = undefined
    this.target = undefined
    this.resize.disconnect()
    window.removeEventListener("scroll", this.queuePosition, true)
    window.removeEventListener("resize", this.queuePosition)
  }
  private stop() {
    this.observer?.disconnect()
    cancelAnimationFrame(this.frame)
    this.frame = 0
    this.hide()
  }
}
