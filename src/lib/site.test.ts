import { describe, expect, it } from "vitest"
import { iconHostsOf, isHostName, normalizeSiteInput, withScheme } from "./site"

describe("normalizeSiteInput", () => {
  const read = (input: string) => normalizeSiteInput(input)?.href ?? null

  it("reads a bare domain as https and keeps a typed scheme", () => {
    expect(read("example.com")).toBe("https://example.com/")
    expect(read("http://192.168.1.1/admin")).toBe("http://192.168.1.1/admin")
  })

  it("reads a loopback host as http, with or without a port", () => {
    expect(read("localhost")).toBe("http://localhost/")
    expect(read("localhost:8787")).toBe("http://localhost:8787/")
    expect(read("app.localhost")).toBe("http://app.localhost/")
    expect(read("[::1]:3000")).toBe("http://[::1]:3000/")
    expect(read("https://localhost:8443")).toBe("https://localhost:8443/")
  })

  it("takes a host without a dot when a scheme or a port says it is one", () => {
    expect(read("http://router/")).toBe("http://router/")
    expect(read("nas:5000")).toBe("https://nas:5000/")
  })

  it("refuses a bare word and text that is not a host", () => {
    for (const input of ["", "github", "ex ample.com", "ftp://example.com"])
      expect(read(input)).toBeNull()
  })
})

describe("withScheme", () => {
  it("keeps an address that has a scheme and puts the given one before one that has none", () => {
    expect(withScheme("HTTPS://example.com/a", "http")).toBe(
      "HTTPS://example.com/a",
    )
    expect(withScheme("ftp://example.com", "https")).toBe("ftp://example.com")
    expect(withScheme("example.com/a", "http")).toBe("http://example.com/a")
    expect(withScheme("example.com:8443", "https")).toBe(
      "https://example.com:8443",
    )
  })
})

describe("isHostName", () => {
  it("accepts domains, punycode and IPv4 addresses", () => {
    for (const host of ["example.com", "xn--bcher-kva.de", "127.0.0.1", "lan"])
      expect(isHostName(host)).toBe(true)
  })

  it("refuses empty labels, other characters and IPv6 addresses", () => {
    for (const host of [
      "",
      "example.com.",
      ".example.com",
      "a..example.com",
      "ex_ample.com",
      "[::1]",
    ])
      expect(isHostName(host)).toBe(false)
  })
})

describe("iconHostsOf", () => {
  it("falls back from a bare domain to its www form", () => {
    expect(iconHostsOf("google.com")).toEqual(["google.com", "www.google.com"])
  })

  it("falls back from a subdomain to its registrable domain", () => {
    expect(iconHostsOf("accounts.google.com")).toEqual([
      "accounts.google.com",
      "google.com",
      "www.google.com",
    ])
  })

  it("keeps a www host first and does not repeat it", () => {
    expect(iconHostsOf("www.github.com")).toEqual([
      "www.github.com",
      "github.com",
    ])
  })

  it("looks up hosts without a registrable domain only as they are", () => {
    expect(iconHostsOf("192.168.1.10")).toEqual(["192.168.1.10"])
    expect(iconHostsOf("localhost")).toEqual(["localhost"])
  })
})
