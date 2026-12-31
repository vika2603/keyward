import { describe, expect, it, vi } from "vitest"
import { expectErrorCode } from "@/lib/test-support"
import {
  changePasswordUrlFor,
  checkPasswordBreach,
  isInsecureHttpUri,
} from "./security-check"

describe("security checks", () => {
  it("checks HIBP with k-anonymity (5-char SHA-1 prefix + Add-Padding: true) and ignores padded 0 lines", async () => {
    // SHA-1("password") = 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8
    const fetchMock = vi.fn(async () => {
      return new Response(
        [
          "00000000000000000000000000000000000:0",
          "1E4C9B93F3F0682250B6CF8331B7EE68FD8:9545824",
          "FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF:0",
        ].join("\r\n"),
        { status: 200 },
      )
    })
    vi.stubGlobal("fetch", fetchMock)

    const count = await checkPasswordBreach("password")
    expect(count).toBe(9545824)
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.pwnedpasswords.com/range/5BAA6",
      expect.objectContaining({
        headers: { "Add-Padding": "true" },
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        signal: expect.any(AbortSignal),
      }),
    )

    // Unbreached password returns 0.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:0")),
    )
    expect(await checkPasswordBreach("k9#Tv!82qM$pL4@wX7zN")).toBe(0)
  })

  it("reports an interrupted response body as a network failure without retrying", async () => {
    const response = new Response("unused")
    vi.spyOn(response, "text").mockRejectedValue(new Error("body interrupted"))
    const request = vi.fn(async () => response)
    vi.stubGlobal("fetch", request)
    await expectErrorCode(checkPasswordBreach("fixture-only"), "network")
    expect(request).toHaveBeenCalledOnce()
  })

  it("builds /.well-known/change-password URLs and flags non-local HTTP URIs", () => {
    expect(changePasswordUrlFor("github.com")).toBe(
      "https://github.com/.well-known/change-password",
    )
    expect(changePasswordUrlFor("")).toBeNull()
    expect(isInsecureHttpUri("http://example.com/login")).toBe(true)
    expect(isInsecureHttpUri("https://example.com/login")).toBe(false)
    expect(isInsecureHttpUri("http://localhost:3000/login")).toBe(false)
    expect(isInsecureHttpUri("http://127.0.0.1:8080/")).toBe(false)
  })
})

it("uses the same-site change page and falls back for cross-site links, lookalikes and custom ports", () => {
  expect(changePasswordUrlFor("accounts.google.com")).toBe(
    "https://myaccount.google.com/signinoptions/password",
  )
  expect(changePasswordUrlFor("6play.fr")).toBe(
    "https://6play.fr/.well-known/change-password",
  )
  expect(changePasswordUrlFor("notgoogle.com")).toBe(
    "https://notgoogle.com/.well-known/change-password",
  )
  expect(changePasswordUrlFor("google.com:8443")).toBe(
    "https://google.com:8443/.well-known/change-password",
  )
  expect(changePasswordUrlFor("example.com@google.com")).toBeNull()
})
