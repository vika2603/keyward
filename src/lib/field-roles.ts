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

export const fieldLabels = {
  "zh-CN": {
    username: "用户名",
    currentPassword: "当前密码",
    newPassword: "新密码或确认密码",
    code: "验证码",
    unknown: "忽略此字段",
    auto: "恢复自动识别",
  },
  en: {
    username: "Username",
    currentPassword: "Current Password",
    newPassword: "New or Confirm Password",
    code: "Verification Code",
    unknown: "Ignore Field",
    auto: "Detect Automatically",
  },
}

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
