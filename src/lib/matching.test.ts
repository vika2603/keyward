import { describe, expect, it } from "vitest"
import { equivalentDomainsOf, ruleForHost, uriMatches } from "./matching"
import { MatchType, type SiteRule } from "./settings"

const page = new URL("https://accounts.example.co.uk:8443/login?next=/home")
const options = {
  defaultMatch: MatchType.Domain,
  equivalentDomains: [] as string[][],
}

describe("uriMatches", () => {
  it("matches the registrable domain by default, including other subdomains", () => {
    expect(uriMatches("https://www.example.co.uk", null, page, options)).toBe(
      true,
    )
    expect(uriMatches("example.co.uk", null, page, options)).toBe(true)
    expect(uriMatches("https://example.com", null, page, options)).toBe(false)
    expect(uriMatches("https://other.co.uk", null, page, options)).toBe(false)
  })

  it("does not take a host that only ends with the domain as the same site", () => {
    const evil = new URL("https://example.co.uk.attacker.net/")
    expect(uriMatches("https://example.co.uk", null, evil, options)).toBe(false)
  })

  it("treats equivalent domains as one site", () => {
    const grouped = {
      ...options,
      equivalentDomains: [["example.co.uk", "example.org"]],
    }
    expect(uriMatches("https://example.org", null, page, grouped)).toBe(true)
    expect(uriMatches("https://example.net", null, page, grouped)).toBe(false)
  })

  it("reads a host in an equivalent domain group as its whole site", () => {
    const grouped = {
      ...options,
      equivalentDomains: [["www.example.co.uk", "login.example.org"]],
    }
    expect(uriMatches("https://example.org", null, page, grouped)).toBe(true)
    expect(
      equivalentDomainsOf("accounts.example.co.uk", grouped.equivalentDomains),
    ).toEqual(["example.org"])
  })

  it("supports regex entries in equivalent domain groups for both matching and concrete lookup", () => {
    const grouped = {
      ...options,
      equivalentDomains: [
        ["example.com", "/^app-\\d+\\.internal\\.net$/"],
        ["/^preview-[a-z0-9]+\\.dev\\d+\\.example$/"],
      ],
    }
    const stagingPage = new URL("https://app-42.internal.net/login")
    expect(uriMatches("https://example.com", null, stagingPage, grouped)).toBe(
      true,
    )
    expect(
      uriMatches(
        "https://app-99.internal.net",
        null,
        new URL("https://example.com/login"),
        grouped,
      ),
    ).toBe(true)
    expect(
      equivalentDomainsOf("app-42.internal.net", grouped.equivalentDomains),
    ).toEqual(["example.com"])
    expect(
      uriMatches(
        "https://preview-abc.dev1.example",
        null,
        new URL("https://preview-xyz.dev2.example/"),
        grouped,
      ),
    ).toBe(true)
    expect(
      uriMatches(
        "https://preview-abc.dev1.example",
        null,
        new URL("https://other.dev2.example/"),
        grouped,
      ),
    ).toBe(false)
  })

  it("shares logins among the sites Apple's list groups, both ways", () => {
    const aliexpress = new URL("https://www.aliexpress.com/")
    expect(
      uriMatches("https://login.alibaba.com", null, aliexpress, options),
    ).toBe(true)
    expect(
      uriMatches(
        "https://aliexpress.com",
        null,
        new URL("https://alibaba.com/"),
        options,
      ),
    ).toBe(true)
    // A host match compares hosts only.
    expect(
      uriMatches("https://alibaba.com", MatchType.Host, aliexpress, options),
    ).toBe(false)
  })

  it("lets a moved site use the logins saved for its old domain, not the other way", () => {
    const newSite = new URL("https://account.mi.com/")
    const oldSite = new URL("https://account.xiaomi.com/")
    expect(uriMatches("https://xiaomi.com", null, newSite, options)).toBe(true)
    expect(uriMatches("https://mi.com", null, oldSite, options)).toBe(false)
  })

  it("takes a host in Apple's list as that host, not its whole site", () => {
    const atlassianId = new URL("https://id.atlassian.com/login")
    expect(uriMatches("https://trello.com", null, atlassianId, options)).toBe(
      true,
    )
    expect(
      uriMatches(
        "https://trello.com",
        null,
        new URL("https://status.atlassian.com/"),
        options,
      ),
    ).toBe(false)
  })

  it("names the sites a page may use logins of, from the settings and from Apple's list", () => {
    expect(
      equivalentDomainsOf("www.aliexpress.com", [
        ["aliexpress.com", "example.org"],
      ]),
    ).toEqual(["example.org", "alibaba.com", "aliexpress.us"])
    expect(equivalentDomainsOf("account.mi.com", [])).toEqual(["xiaomi.com"])
    expect(equivalentDomainsOf("xiaomi.com", [])).toEqual([])
  })

  it("compares host and port for a host match", () => {
    expect(
      uriMatches(
        "https://accounts.example.co.uk:8443",
        MatchType.Host,
        page,
        options,
      ),
    ).toBe(true)
    expect(
      uriMatches(
        "https://accounts.example.co.uk",
        MatchType.Host,
        page,
        options,
      ),
    ).toBe(false)
    expect(
      uriMatches(
        "https://www.example.co.uk:8443",
        MatchType.Host,
        page,
        options,
      ),
    ).toBe(false)
  })

  it("supports starts-with, exact, regular expression and never", () => {
    expect(
      uriMatches(
        "https://accounts.example.co.uk:8443/log",
        MatchType.StartsWith,
        page,
        options,
      ),
    ).toBe(true)
    expect(uriMatches(page.href, MatchType.Exact, page, options)).toBe(true)
    expect(
      uriMatches(
        "https://accounts.example.co.uk:8443/login",
        MatchType.Exact,
        page,
        options,
      ),
    ).toBe(false)
    expect(
      uriMatches(
        "^https://accounts\\.",
        MatchType.RegularExpression,
        page,
        options,
      ),
    ).toBe(true)
    expect(uriMatches("(", MatchType.RegularExpression, page, options)).toBe(
      false,
    )
    expect(uriMatches(page.href, MatchType.Never, page, options)).toBe(false)
  })

  it("does not offer an https login to an http page", () => {
    const http = new URL("http://accounts.example.co.uk/login")
    expect(uriMatches("https://example.co.uk", null, http, options)).toBe(false)
    expect(uriMatches("example.co.uk", null, http, options)).toBe(true)
  })

  it("uses the default match type when the entry has none", () => {
    const hostDefault = { ...options, defaultMatch: MatchType.Host }
    expect(
      uriMatches("https://www.example.co.uk", null, page, hostDefault),
    ).toBe(false)
  })
})

describe("ruleForHost", () => {
  const rule = (host: string): SiteRule => ({
    id: host,
    host,
    match: null,
    provider: "all",
    behavior: "default",
  })

  it("picks the most specific rule that covers the host", () => {
    const rules = [rule("example.com"), rule("login.example.com")]
    expect(ruleForHost(rules, "login.example.com")?.host).toBe(
      "login.example.com",
    )
    expect(ruleForHost(rules, "www.example.com")?.host).toBe("example.com")
    expect(ruleForHost(rules, "example.org")).toBeNull()
    expect(ruleForHost(rules, "notexample.com")).toBeNull()
  })

  it("supports glob wildcards in equivalent domain groups and site rules", () => {
    const grouped = {
      ...options,
      equivalentDomains: [
        ["example.com", "*-staging.internal.net"],
        ["10.0.*.*"],
      ],
    }
    expect(
      uriMatches(
        "https://example.com",
        null,
        new URL("https://api-staging.internal.net/login"),
        grouped,
      ),
    ).toBe(true)
    expect(
      equivalentDomainsOf(
        "web-staging.internal.net",
        grouped.equivalentDomains,
      ),
    ).toEqual(["example.com"])
    expect(
      uriMatches(
        "http://10.0.1.5",
        null,
        new URL("http://10.0.99.12/login"),
        grouped,
      ),
    ).toBe(true)
    expect(
      uriMatches(
        "http://10.0.1.5",
        null,
        new URL("http://10.1.1.5/login"),
        grouped,
      ),
    ).toBe(false)
    // IPv4 globs match digits only, not attacker domains sharing the prefix.
    expect(
      uriMatches(
        "http://10.0.1.5",
        null,
        new URL("http://10.0.evil.com/login"),
        grouped,
      ),
    ).toBe(false)
  })

  it("ignores unsafe wildcard patterns in equivalent domain groups", () => {
    const unsafe = {
      ...options,
      equivalentDomains: [["example.*"], ["*.com"], ["*.github.io"]],
    }
    expect(
      uriMatches(
        "https://example.com",
        null,
        new URL("https://example.attacker.net/"),
        unsafe,
      ),
    ).toBe(false)
    expect(
      uriMatches(
        "https://bank.com",
        null,
        new URL("https://attacker.com/"),
        unsafe,
      ),
    ).toBe(false)
    expect(
      uriMatches(
        "https://me.github.io",
        null,
        new URL("https://attacker.github.io/"),
        unsafe,
      ),
    ).toBe(false)
  })

  it("matches regex site rules while letting explicit host rules take precedence", () => {
    const rules: SiteRule[] = [
      { ...rule("^.*-staging\\.example\\.com$"), isRegex: true },
      rule("*-staging.example.com"),
      { ...rule("("), isRegex: true },
      rule("special-staging.example.com"),
    ]
    expect(ruleForHost(rules, "api-staging.example.com")?.host).toBe(
      "*-staging.example.com",
    )
    expect(ruleForHost(rules, "special-staging.example.com")?.host).toBe(
      "special-staging.example.com",
    )
    expect(ruleForHost(rules, "prod.example.com")).toBeNull()
  })
})
