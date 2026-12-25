import { afterEach, describe, expect, it, vi } from "vitest"
import { setLanguage } from "@/lib/i18n"
import { RequestError } from "@/lib/messaging"
import { ApiError } from "@/lib/providers/bitwarden/api"
import { VaultError } from "@/lib/providers/types"
import { errorCodeOf, errorMessage } from "./errors"

afterEach(() => {
  setLanguage("en")
  vi.restoreAllMocks()
})

describe("errorMessage", () => {
  it("translates a code the view threw as it does one from the background", () => {
    const fromView = new VaultError(
      "A username changes only with a new password",
      "apple.usernameUnchanged",
    )
    const fromBackground = new RequestError(
      "Passwords did not change the username",
      "apple.usernameUnchanged",
    )
    for (const [language, expected] of [
      ["en", "Passwords didn't change the username."],
      ["zh-CN", "Passwords 没有更改用户名。"],
    ] as const) {
      setLanguage(language)
      expect(errorMessage(fromView)).toBe(expected)
      expect(errorMessage(fromBackground)).toBe(expected)
    }
  })

  it("keeps a cancelled action thrown in the view silent", () => {
    expect(errorMessage(new VaultError("Replaced", "cancelled"))).toBeNull()
  })

  it("shows no developer text for an unexpected error, in either language", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const unexpected = [
      new Error("TypeError in the view"),
      new RequestError("TypeError in the background", "internal"),
      new RequestError("TypeError in a newer background", "later.code"),
    ]
    for (const language of ["en", "zh-CN"] as const) {
      setLanguage(language)
      for (const error of unexpected) {
        const message = errorMessage(error)
        expect(message).toBeTruthy()
        expect(message).not.toContain("TypeError")
      }
    }
    expect(warn).not.toHaveBeenCalled()
  })

  it("says the server failed without quoting anything when the server wrote no message", () => {
    const fromProxy = new ApiError(502, null)
    const relayed = new RequestError(fromProxy.message, fromProxy.code)
    for (const [language, expected] of [
      ["en", "The server returned an error."],
      ["zh-CN", "服务器返回错误。"],
    ] as const) {
      setLanguage(language)
      expect(errorMessage(fromProxy)).toBe(expected)
      expect(errorMessage(relayed)).toBe(expected)
    }
  })

  it("quotes a message the server wrote for users", () => {
    const error = new ApiError(400, {
      message: "The item was changed elsewhere.",
    })
    expect(errorMessage(error)).toBe(
      "The server returned an error: The item was changed elsewhere.",
    )
  })

  it("says a request the background stopped answering was interrupted", () => {
    const error = new RequestError(
      "The message channel closed before a response was received",
      "interrupted",
    )
    expect(errorMessage(error)).toBe("The action was interrupted.")
    setLanguage("zh-CN")
    expect(errorMessage(error)).toBe("操作已中断。")
  })
})

describe("errorCodeOf", () => {
  it("reads the code of either error class, and none of a plain error", () => {
    expect(errorCodeOf(new VaultError("Locked", "locked"))).toBe("locked")
    expect(errorCodeOf(new RequestError("Locked", "locked"))).toBe("locked")
    expect(errorCodeOf(new Error("Locked"))).toBeNull()
  })
})
