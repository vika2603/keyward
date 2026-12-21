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

/** Only display the ID or name, keeping the type and form identity for matching. */
export function fieldName(key: string): string {
  try {
    const parts: unknown = JSON.parse(key)
    if (Array.isArray(parts)) {
      const name: unknown = parts[1] || parts[2]
      if (typeof name === "string") return name
    }
  } catch {}
  return ""
}
