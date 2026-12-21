import { expect, it } from "vitest"
import { appendsCode, hasAppendedCode } from "./appended-code"
import { isHostName } from "./site"
import hosts from "./site-data/apple-2fa.json"
import pages from "./site-data/apple-change-password-urls.json"

it("only accepts hostname keys and HTTPS change pages without credentials", () => {
  for (const host of [...hosts, ...Object.keys(pages)])
    expect(isHostName(host) && host.includes(".")).toBe(true)
  for (const page of Object.values(pages)) {
    const url = new URL(page)
    expect([url.protocol, url.username, url.password, url.port]).toEqual([
      "https:",
      "",
      "",
      "",
    ])
  }
})
it("requires an eligible host, an exact known prefix and a plausible code", () => {
  expect(appendsCode("login.etrade.com")).toBe(true)
  expect(appendsCode("redhat.com")).toBe(false)
  expect(appendsCode("notauth.redhat.com")).toBe(false)
  expect(hasAppendedCode("auth.redhat.com", "test123456", "test")).toBe(true)
  expect(hasAppendedCode("auth.redhat.com", "test123456", "other")).toBe(false)
  expect(hasAppendedCode("example.com", "test123456", "test")).toBe(false)
  expect(hasAppendedCode("usaa.com", "testabc123", "test")).toBe(false)
  expect(hasAppendedCode("usaa.com", "test1234", "test")).toBe(false)
})
