import { describe, expect, it } from "vitest"
import { MAX_PASSWORD_LENGTH } from "../limits"
import { loginEdit } from "./validation"

describe("loginEdit", () => {
  it("takes a password as long as a vault keeps, and refuses a longer one", () => {
    const longest = "p".repeat(MAX_PASSWORD_LENGTH)
    expect(loginEdit({ name: "Renamed", password: longest })).toEqual({
      name: "Renamed",
      password: longest,
    })
    expect(() => loginEdit({ password: `${longest}p` })).toThrow(
      expect.objectContaining({ code: "invalidInput" }),
    )
  })

  it("refuses a change sent as a list rather than as named fields", () => {
    expect(() => loginEdit([])).toThrow(
      expect.objectContaining({ code: "invalidInput" }),
    )
  })
})
