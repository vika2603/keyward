import type { ContentMessage } from "@/background/api"
import type { Language } from "@/lib/i18n/language"
import { markOwnHost } from "./deep-dom"
import { FieldIndex } from "./field-finder"
import { chooseRole, fieldKey } from "./field-roles"
import type { FieldTracker } from "./field-tracker"
import { type FillHandlers, isSandboxedFrame } from "./fill-handlers"
import type { InlineMenu } from "./overlays"

type Action = Extract<
  ContentMessage,
  {
    type:
      | "inspectField"
      | "fillField"
      | "setFieldRole"
      | "fieldRoleSaved"
      | "cycleHint"
  }
>

/** A native menu may outlive focus, a framework re-render or a system confirmation. */
export class FieldActions {
  private target: {
    input: HTMLInputElement
    key: string | null
    type: string
    token: string
    path: string
  } | null = null
  private notice?: HTMLElement

  constructor(
    private readonly fills: FillHandlers,
    private readonly fields: FieldTracker,
    private readonly menu: InlineMenu,
    private readonly language: () => Language,
  ) {}

  capture(element: EventTarget | null) {
    this.target =
      element instanceof HTMLInputElement
        ? {
            input: element,
            key: fieldKey(element),
            type: element.type,
            // randomUUID is unavailable on ordinary HTTP pages.
            token: crypto.getRandomValues(new Uint8Array(16)).toBase64(),
            path: location.pathname,
          }
        : null
  }

  private hint(zh: string, en: string, duration = 1900) {
    this.notice?.remove()
    const toast = document.createElement("keyward-hint")
    toast.setAttribute("role", "status")
    toast.textContent = this.language() === "zh-CN" ? zh : en
    toast.style.cssText =
      "all:initial;position:fixed;bottom:22px;left:50%;transform:translateX(-50%);z-index:2147483647;padding:8px 14px;border-radius:10px;background:#242528;color:#fff;font:14px system-ui;pointer-events:none"
    markOwnHost(toast)
    document.documentElement.append(toast)
    this.notice = toast
    setTimeout(() => toast.remove(), duration)
  }

  reportFill(filled: boolean) {
    if (!filled && !isSandboxedFrame())
      this.hint(
        "填充失败。请右键输入框，在 Keyward 中指定字段用途",
        "Couldn’t fill. Right-click the field → Keyward → Set Field Type",
        4500,
      )
    return filled
  }
  handle(message: Action) {
    if (message.origin !== location.origin || isSandboxedFrame()) return false
    if (message.type === "fieldRoleSaved") {
      if (message.role === "auto")
        this.hint("已恢复自动识别", "Automatic detection restored")
      else this.hint("已记住字段用途", "Field type saved")
      return true
    }
    if (message.type === "cycleHint") {
      this.hint(
        `已填充账号 ${message.index} / ${message.total}`,
        `Filled login ${message.index} / ${message.total}`,
      )
      return true
    }
    const target = this.target
    const input = target?.input
    if (
      !target ||
      !input?.isConnected ||
      target.path !== location.pathname ||
      input.type !== target.type ||
      fieldKey(input) !== target.key ||
      !this.fills.canFillField(input)
    ) {
      this.hint("请在可见输入框上重新右键", "Right-click a visible input again")
      return false
    }
    if (message.type === "setFieldRole") {
      const key = chooseRole(input, message.role)
      if (key === false)
        this.hint("字段类型不匹配，未更改", "Incompatible field type")
      else {
        this.menu.close()
        if (key === null) {
          this.fields.scan()
          this.hint(
            "无法唯一识别此字段，仅对当前页面生效",
            "No unique field identifier. Applied to this page only.",
            3500,
          )
        }
      }
      return key
    }
    const kind = this.kind(input)
    if (!kind) {
      this.hint("请先指定字段用途", "Choose the field type first")
      return false
    }
    if (message.type === "inspectField") return { kind, token: target.token }
    if (
      message.token !== target.token ||
      message.kind !== kind ||
      !message.value
    )
      return false
    this.target = null
    this.menu.close()
    this.fills.fillField(input, message)
    return true
  }
  private kind(input: HTMLInputElement) {
    const index = new FieldIndex()
    const role = index.role(input)
    if (role === "unknown" || role === "newPassword") return null
    if (role === "code" || (!role && this.fields.isCode(input))) return "code"
    if (!this.fields.isLogin(input)) return null
    if (input.type === "password")
      return index.isEffectivePassword(input) && !index.isNewPassword(input)
        ? "password"
        : null
    return ["email", "text", "tel", "number", "search"].includes(input.type) &&
      !index.isEffectivePassword(input)
      ? "username"
      : null
  }
}
