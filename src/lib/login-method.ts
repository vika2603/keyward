export type HintPosition =
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right"
export const loginMethods = [
  "password",
  "passkey",
  "Google",
  "Apple",
  "Microsoft",
  "GitHub",
  "Facebook",
  "Discord",
  "WeChat",
  "SSO",
] as const
export type LoginMethod = (typeof loginMethods)[number]
export type MethodHint = { method: LoginMethod; pinned: boolean } | "off"
export function isLoginMethod(value: unknown): value is LoginMethod {
  return loginMethods.some((method) => method === value)
}
