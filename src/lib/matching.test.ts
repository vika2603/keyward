import { describe, expect, it } from "vitest"
import { equivalentDomainsOf, uriMatches } from "./matching"
import { MatchType } from "./setting-values"

const page = new URL("https://accounts.example.co.uk:8443/login?next=/home")
const options = {
  defaultMatch: MatchType.Domain,
  equivalentDomains: [] as string[][],
}

describe("uriMatches", () => {
  it("respects the saved match mode including port, path and query", () => {
    const { Host, StartsWith, Exact, RegularExpression, Never } = MatchType
    for (const [mode, saved, matches] of [
      [null, "https://www.example.co.uk", true],
      [null, "example.co.uk", true],
      [null, "https://other.co.uk", false],
      [Host, page.origin, true],
      [Host, "https://accounts.example.co.uk", false],
      [Host, "https://www.example.co.uk:8443", false],
      [StartsWith, `${page.origin}/log`, true],
      [Exact, page.href, true],
      [Exact, `${page.origin}/login`, false],
      [RegularExpression, "^https://accounts\\.", true],
      [RegularExpression, "(", false],
      [Never, page.href, false],
    ] as const) {
      expect(uriMatches(saved, mode, page, options), `${mode} ${saved}`).toBe(
        matches,
      )
    }
    const hostDefault = { ...options, defaultMatch: Host }
    expect(
      uriMatches("https://www.example.co.uk", null, page, hostDefault),
    ).toBe(false)
  })

  it("rejects misleading suffixes and HTTPS downgrades but allows a bare domain on HTTP", () => {
    const saved = "https://example.co.uk"
    const unrelated = new URL("https://example.co.uk.attacker.net/")
    const http = new URL("http://accounts.example.co.uk/login")
    expect(uriMatches(saved, null, unrelated, options)).toBe(false)
    expect(uriMatches(saved, null, http, options)).toBe(false)
    expect(uriMatches("example.co.uk", null, http, options)).toBe(true)
  })

  it("distinguishes Apple's two-way groups, one-way moves and host-only entries", () => {
    for (const [saved, host, matches] of [
      ["login.alibaba.com", "www.aliexpress.com", true],
      ["aliexpress.com", "alibaba.com", true],
      ["xiaomi.com", "account.mi.com", true],
      ["mi.com", "account.xiaomi.com", false],
      ["trello.com", "id.atlassian.com", true],
      ["trello.com", "status.atlassian.com", false],
    ] as const) {
      expect(
        uriMatches(
          `https://${saved}`,
          null,
          new URL(`https://${host}/`),
          options,
        ),
        `${saved} → ${host}`,
      ).toBe(matches)
    }
    const ali = new URL("https://www.aliexpress.com/")
    expect(
      uriMatches("https://alibaba.com", MatchType.Host, ali, options),
    ).toBe(false)
    expect(
      equivalentDomainsOf(ali.hostname, [["aliexpress.com", "example.org"]]),
    ).toEqual(["example.org", "alibaba.com", "aliexpress.us"])
    expect(equivalentDomainsOf("account.mi.com", [])).toEqual(["xiaomi.com"])
    expect(equivalentDomainsOf("xiaomi.com", [])).toEqual([])
  })
})

describe("equivalent domain groups", () => {
  it("expands a concrete host to its site without admitting unrelated sites", () => {
    const equivalentDomains = [["www.example.co.uk", "login.example.org"]]
    const grouped = { ...options, equivalentDomains }
    expect(uriMatches("https://example.org", null, page, grouped)).toBe(true)
    expect(uriMatches("https://example.net", null, page, grouped)).toBe(false)
    expect(equivalentDomainsOf(page.hostname, equivalentDomains)).toEqual([
      "example.org",
    ])
  })

  it("expands regex and glob groups both ways and returns only concrete hosts", () => {
    const equivalentDomains = [
      [
        "example.com",
        "/^app-\\d+\\.internal\\.net$/",
        "*-staging.internal.net",
      ],
      ["/^preview-[a-z0-9]+\\.dev\\d+\\.example$/"],
    ]
    for (const [saved, host, matches] of [
      ["example.com", "app-42.internal.net", true],
      ["app-99.internal.net", "example.com", true],
      ["preview-abc.dev1.example", "preview-xyz.dev2.example", true],
      ["preview-abc.dev1.example", "other.dev2.example", false],
      ["example.com", "api-staging.internal.net", true],
    ] as const) {
      const url = new URL(`https://${host}/login`)
      expect(
        uriMatches(`https://${saved}`, null, url, {
          ...options,
          equivalentDomains,
        }),
        host,
      ).toBe(matches)
    }
    for (const host of ["app-42.internal.net", "web-staging.internal.net"])
      expect(equivalentDomainsOf(host, equivalentDomains)).toEqual([
        "example.com",
      ])
  })

  it("limits IPv4 globs to digits and ignores broad or public suffix patterns", () => {
    const equivalentDomains = [
      ["10.0.*.*"],
      ["example.*"],
      ["*.com"],
      ["*.github.io"],
    ]
    for (const [saved, host, matches] of [
      ["10.0.1.5", "10.0.99.12", true],
      ["10.0.1.5", "10.1.1.5", false],
      ["10.0.1.5", "10.0.evil.com", false],
      ["example.com", "example.attacker.net", false],
      ["bank.com", "attacker.com", false],
      ["me.github.io", "attacker.github.io", false],
    ] as const) {
      const url = new URL(`http://${host}/login`)
      expect(
        uriMatches(`http://${saved}`, null, url, {
          ...options,
          equivalentDomains,
        }),
        host,
      ).toBe(matches)
    }
  })
})
