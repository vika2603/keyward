// @vitest-environment happy-dom
import { expect, it } from "vitest"
import { methodOf } from "./login-hint"

it("recognizes explicit sign-in controls in English and Chinese", () => {
  const button = document.createElement("button")
  for (const [label, method] of [
    ["Continue with Google", "Google"],
    ["Sign in with Apple ID", "Apple"],
    ["Log in via GitHub", "GitHub"],
    ["Sign in with a passkey", "passkey"],
    ["使用 Google 账号登录", "Google"],
    ["通过微信登录", "WeChat"],
    ["使用通行密钥登录", "passkey"],
    ["企业 SSO 登录", "SSO"],
    ["Google", null],
    ["Connect with Apple", null],
    ["Sign in", null],
    ["Sign up with Google", null],
    ["Continue with Other", null],
  ] as const) {
    button.textContent = label
    expect(methodOf(button, false), label).toBe(method)
  }
  button.textContent = "登录"
  expect(methodOf(button, true)).toBe("password")
  button.setAttribute("aria-label", "Continue with Microsoft")
  expect(methodOf(button, true)).toBe("Microsoft")
})
