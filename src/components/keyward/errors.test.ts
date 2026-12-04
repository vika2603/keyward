import { afterEach, describe, expect, it } from "vitest"
import { setLanguage } from "@/lib/i18n"
import { RequestError } from "@/lib/messaging"
import { VaultError } from "@/lib/providers/types"
import { errorCodeOf, errorMessage } from "./errors"

afterEach(() => setLanguage("en"))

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
})

describe("errorCodeOf", () => {
  it("reads the code of either error class, and none of a plain error", () => {
    expect(errorCodeOf(new VaultError("Locked", "locked"))).toBe("locked")
    expect(errorCodeOf(new RequestError("Locked", "locked"))).toBe("locked")
    expect(errorCodeOf(new Error("Locked"))).toBeNull()
  })
})
