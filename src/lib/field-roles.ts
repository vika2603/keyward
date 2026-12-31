import { byLanguage } from "./i18n/language"

export const FIELD_ROLES = [
  "username",
  "currentPassword",
  "newPassword",
  "code",
  "unknown",
  "auto",
] as const
export type FieldChoice = (typeof FIELD_ROLES)[number]
export type FieldRole = Exclude<FieldChoice, "auto">
export type FieldRule = { key: string; role: FieldRole }

export const fieldLabels = /* @__PURE__ */ byLanguage({
  username: ["Username", "用户名"],
  currentPassword: ["Current Password", "当前密码"],
  newPassword: ["New or Confirm Password", "新密码或确认密码"],
  code: ["Verification Code", "验证码"],
  unknown: ["Ignore Field", "忽略此字段"],
  auto: ["Detect Automatically", "恢复自动识别"],
})

export function typeAcceptsRole(type: string, choice: FieldChoice) {
  const password = choice === "currentPassword" || choice === "newPassword"
  if (password && type !== "password") return false
  if (
    choice === "username" &&
    !["text", "email", "tel", "number", "search"].includes(type)
  )
    return false
  if (
    choice === "code" &&
    !["text", "tel", "number", "password"].includes(type)
  )
    return false
  return true
}
