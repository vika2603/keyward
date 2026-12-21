import { describe, expect, it } from "vitest"
import { defaultGeneratorOptions } from "./generator"
import { MatchType } from "./setting-values"
import {
  behaviorForHost,
  explainHost,
  type LegacyGeneralSettings,
  listBehaviors,
  parseSiteEntry,
  preferPattern,
  type SiteEntry,
  type SiteRule,
  siteEntriesFrom,
  sitesForHost,
  upgradeLegacyRules,
  withoutSavePrompt,
  withRuleSites,
  withSiteEntries,
} from "./site-rules"

const site = (
  name: string,
  behavior: SiteEntry["behavior"],
  rules: string[] = [],
): SiteEntry => ({ site: name, rules, behavior })

const rule = (id: string, behavior: SiteRule["behavior"]): SiteRule => ({
  id,
  name: id,
  behavior,
})

describe("behaviorForHost", () => {
  it("only reorders ties, preserving more specific settings and unrelated entries", () => {
    const host = "ab.example.com"
    const exact = site(host, { askSave: false })
    const a = site("a*.example.com", { autoSubmit: true })
    const b = site("*b.example.com", { autoSubmit: false })
    const all = [a, exact, b]
    expect(behaviorForHost(all, [], host).behavior.autoSubmit).toBe(true)
    const reordered = preferPattern(all, host, b.site, a.site)
    expect(reordered).toEqual([b, a, exact])
    expect(behaviorForHost(reordered, [], host).behavior).toEqual({
      askSave: false,
      autoSubmit: false,
    })
    expect(preferPattern(all, host, b.site, host)).toBe(all)
    expect(preferPattern(all, "ac.example.com", b.site, a.site)).toBe(all)
  })

  it("keeps the order of tied regexes across edits without letting them overtake a wildcard", () => {
    const host = "ab.example.com"
    const a = site("/^a/", { askSave: true })
    const b = site("/^ab/", { askSave: false })
    const glob = site("*.example.com", { askUpdate: false })
    const reordered = preferPattern([a, glob, b], host, b.site, a.site)
    expect(sitesForHost(reordered, host)).toEqual([glob, b, a])
    expect(preferPattern(reordered, host, a.site, glob.site)).toBe(reordered)
  })

  it("compares nested wildcards with inherited domains independently of insertion order", () => {
    const hosts = [
      "login.dev.example.com",
      "log*.dev.example.com",
      "*.dev.example.com",
      "dev.example.com",
      "*.example.com",
      "example.com",
      "/^login/",
    ]
    const entries = hosts.map((name) => site(name, { askSave: false }))
    for (const order of [entries, [...entries].reverse()]) {
      expect(
        sitesForHost(order, "LOGIN.dev.example.com.").map(
          (entry) => entry.site,
        ),
      ).toEqual(hosts)
      expect(
        sitesForHost(order, "dev.example.com").map((entry) => entry.site),
      ).toEqual(["dev.example.com", "*.example.com", "example.com"])
      expect(
        sitesForHost(order, "example.com").map((entry) => entry.site),
      ).toEqual(["example.com"])
    }
  })

  it("keeps ties stable and explains each field using the same order as the runtime", () => {
    const rules = [
      rule("first", { autoSubmit: false }),
      { ...rule("paused", { autoSubmit: true }), paused: true },
      rule("last", { autoSubmit: true }),
    ]
    const sites = [
      site("dev.example.com", { askSave: false, autoSubmit: true }),
      site("lo*.dev.example.com", { autoSubmit: false }, [
        "last",
        "paused",
        "first",
      ]),
      site("*in.dev.example.com", { autoSubmit: true }),
    ]
    const host = "login.dev.example.com"
    const result = explainHost(sites, rules, host)
    expect(result.behavior).toEqual({ autoSubmit: false, askSave: false })
    expect(result.sources).toEqual(behaviorForHost(sites, rules, host).sources)
    expect(result.overridden("askSave")).toEqual([])
    expect(
      result
        .overridden("autoSubmit")
        .map(({ source }) => source.rule?.id ?? source.site.site),
    ).toEqual(["first", "last", "*in.dev.example.com", "dev.example.com"])
  })

  it("keeps the list in sync with lookup across parents, patterns and paused rules", () => {
    const rules = [
      { ...rule("first", { autoSubmit: true }), paused: true },
      rule("second", { autoSubmit: false }),
    ]
    const wildcard = site("*.example.com", { httpAuth: false })
    const login = site("login.example.com", {}, ["first", "second"])
    const sites = [
      site("example.com", { askSave: false }),
      wildcard,
      site("/^login/", { crossSiteFrames: false }),
      login,
    ]
    const listing = listBehaviors(sites, rules)
    const resolved = behaviorForHost(sites, rules, "login.example.com")
    expect(resolved.behavior).toEqual({
      askSave: false,
      httpAuth: false,
      crossSiteFrames: false,
      autoSubmit: false,
    })
    expect(listing.get(login)).toEqual(resolved)
    expect(listing.get(wildcard)?.behavior).toEqual({
      httpAuth: false,
    })
  })

  it("takes each item from the closest site that sets it, by itself or through its rules", () => {
    const rules = [rule("click", { menuTrigger: "click", autoSubmit: true })]
    const sites = [
      site("example.com", {}, ["click"]),
      site("login.example.com", { askSave: true }),
    ]
    const login = behaviorForHost(sites, rules, "login.example.com")
    expect(login.behavior).toEqual({
      menuTrigger: "click",
      askSave: true,
      autoSubmit: true,
    })
    expect(login.sources.menuTrigger).toEqual({
      site: sites[0],
      rule: rules[0],
    })
    expect(login.sources.askSave).toEqual({ site: sites[1], rule: null })
  })

  it("puts a site's own items before its rules', and a rule listed earlier before a later one", () => {
    const rules = [
      rule("quiet", { menuTrigger: "off" }),
      rule("click", { menuTrigger: "click", autoSubmit: true }),
    ]
    const sites = [
      site("example.com", { autoSubmit: false }, ["click", "quiet"]),
    ]
    expect(behaviorForHost(sites, rules, "example.com").behavior).toEqual({
      menuTrigger: "off",
      autoSubmit: false,
    })
  })

  it("puts a host before a wildcard, and a wildcard before a regular expression", () => {
    const sites = [
      site("/-staging\\.example\\.com$/", { menuTrigger: "off" }),
      site("*-staging.example.com", { menuTrigger: "click" }),
      site("special-staging.example.com", { menuTrigger: "focus" }),
    ]
    const triggerOn = (host: string) =>
      behaviorForHost(sites, [], host).behavior.menuTrigger
    expect(triggerOn("api-staging.example.com")).toBe("click")
    expect(triggerOn("special-staging.example.com")).toBe("focus")
    expect(triggerOn("prod.example.com")).toBeUndefined()
  })

  it("does not take a host that only ends with a site's name", () => {
    const sites = [site("example.com", { enabled: false })]
    expect(behaviorForHost(sites, [], "notexample.com").behavior).toEqual({})
    expect(
      behaviorForHost(sites, [], "example.com.attacker.net").behavior,
    ).toEqual({})
  })
})

describe("withoutSavePrompt", () => {
  it("turns the offer off by the host's own site, ahead of any rule it takes on", () => {
    const rules = [rule("asks", { askSave: true })]
    const next = withoutSavePrompt(
      [site("host.example", { menuTrigger: "click" }, ["asks"])],
      "host.example",
    )
    expect(next).toEqual([
      site(
        "host.example",
        { menuTrigger: "click", askSave: false, askUpdate: false },
        ["asks"],
      ),
    ])
    expect(behaviorForHost(next, rules, "host.example").behavior.askSave).toBe(
      false,
    )
  })

  it("adds the host as a site of its own when it has none", () => {
    const parent = site("example.com", { askSave: true })
    expect(withoutSavePrompt([parent], "login.example.com")).toEqual([
      parent,
      site("login.example.com", { askSave: false, askUpdate: false }),
    ])
  })
})

describe("withRuleSites", () => {
  it("gives the rule to the sites listed, adding those not yet there, and takes it from the rest", () => {
    const sites = [
      site("a.example", { autoSubmit: true }, ["other", "rule"]),
      site("b.example", {}, ["other"]),
    ]
    expect(withRuleSites(sites, "rule", ["b.example", "c.example"])).toEqual([
      site("a.example", { autoSubmit: true }, ["other"]),
      site("b.example", {}, ["other", "rule"]),
      site("c.example", {}, ["rule"]),
    ])
  })

  it("drops a site that losing the rule leaves setting nothing", () => {
    const sites = [
      site("a.example", {}, ["rule"]),
      site("b.example", { askSave: false }, ["rule"]),
      site("c.example", {}),
    ]
    expect(withRuleSites(sites, "rule", [])).toEqual([
      site("b.example", { askSave: false }),
      site("c.example", {}),
    ])
  })
})

describe("withSiteEntries", () => {
  it("keeps the original pattern's position and appends additional sites after existing patterns", () => {
    const original = site("*.example.org", {})
    const other = site("*.example.net", {})
    const added = site("*-test.example.net", { autoSubmit: false })
    const edited = site(original.site, { autoSubmit: false })
    expect(
      withSiteEntries([original, other], original.site, [added, edited]),
    ).toEqual([edited, other, added])
    expect(() =>
      withSiteEntries([original, other, added], original.site, [edited, added]),
    ).toThrow()
  })

  it("adds a site already there into its entry, keeping what the new one does not set", () => {
    const sites = [
      site("github.com", { menuTrigger: "click", autoSubmit: true }, ["work"]),
    ]
    expect(
      withSiteEntries(sites, null, [
        site("github.com", { menuTrigger: "off" }, ["quiet", "work"]),
        site("example.com", {}),
      ]),
    ).toEqual([
      site("github.com", { menuTrigger: "off", autoSubmit: true }, [
        "work",
        "quiet",
      ]),
      site("example.com", {}),
    ])
  })

  it("puts an edited site in place of the one it was, under its new name", () => {
    const sites = [
      site("a.example", {}),
      site("b.example", {}),
      site("c.example", {}),
    ]
    expect(
      withSiteEntries(sites, "b.example", [
        site("d.example", { enabled: false }),
      ]),
    ).toEqual([
      site("a.example", {}),
      site("d.example", { enabled: false }),
      site("c.example", {}),
    ])
  })
})

describe("upgradeLegacyRules", () => {
  const general: LegacyGeneralSettings = {
    menuTrigger: "focus",
    askSave: true,
    askUpdate: true,
    defaultMatch: MatchType.Domain,
    defaultSaveTarget: null,
  }

  it("makes each rule a site of its own, keeping only the first rule for a site", () => {
    expect(
      upgradeLegacyRules(
        [
          { id: "1", host: "example.com", behavior: "noSave", provider: "all" },
          {
            id: "2",
            host: "example.com",
            behavior: "menuOnClick",
            backend: "apple",
          },
          { id: "3", host: "^b\\.", isRegex: true, behavior: "disabled" },
          { id: "4", host: "not a host", behavior: "default" },
        ],
        general,
      ),
    ).toEqual([
      // The regular expression after it may take in the same hosts and turns Keyward off.
      site("example.com", { askSave: false, askUpdate: false, enabled: true }),
      site("/^b\\./", { enabled: false }),
    ])
  })

  it("keeps on each host what its rule decided, where a wider site after it sets the same item", () => {
    const sites = upgradeLegacyRules(
      [
        { id: "1", host: "example.com", behavior: "disabled" },
        { id: "2", host: "app.example.com", behavior: "default" },
        {
          id: "3",
          host: "parent.test",
          behavior: "default",
          provider: "apple",
        },
        {
          id: "4",
          host: "child.parent.test",
          behavior: "default",
          provider: "all",
        },
        {
          id: "5",
          host: "^[a-z]+\\.corp\\.test$",
          isRegex: true,
          behavior: "disabled",
        },
        { id: "6", host: "wiki.corp.test", behavior: "menuOnClick" },
      ],
      { ...general, menuTrigger: "off" },
    )
    const behaviorOn = (host: string) =>
      behaviorForHost(sites, [], host).behavior
    expect(behaviorOn("app.example.com").enabled).toBe(true)
    expect(behaviorOn("other.example.com").enabled).toBe(false)
    expect(behaviorOn("child.parent.test").vaults).toEqual([
      "apple",
      "bitwarden",
    ])
    expect(behaviorOn("other.parent.test").vaults).toEqual(["apple"])
    expect(behaviorOn("wiki.corp.test")).toEqual({
      enabled: true,
      menuTrigger: "click",
    })
    expect(behaviorOn("mail.corp.test").enabled).toBe(false)
  })

  it("pins an item to the general setting the rule left in force", () => {
    const sites = upgradeLegacyRules(
      [
        { id: "1", host: "app.example.com", behavior: "default" },
        { id: "2", host: "example.com", behavior: "menuOnClick" },
      ],
      { ...general, menuTrigger: "off" },
    )
    expect(sites[0]).toEqual(site("app.example.com", { menuTrigger: "off" }))
  })
})

describe("parseSiteEntry", () => {
  it("keeps a typed address as its host, a wildcard host as written, and text between slashes as a regular expression", () => {
    expect(parseSiteEntry(" https://Vault.Example.cc/login ")).toBe(
      "vault.example.cc",
    )
    expect(parseSiteEntry("*.Example.net")).toBe("*.example.net")
    expect(parseSiteEntry("/^app-\\d+\\./")).toBe("/^app-\\d+\\./")
    expect(parseSiteEntry("^app\\.", true)).toBe("/^app\\./")
  })

  it("reads a wildcard host only from the host, not from an address's path or query", () => {
    expect(parseSiteEntry("https://example.com/login?next=1")).toBe(
      "example.com",
    )
    expect(parseSiteEntry("https://example.com/*")).toBe("example.com")
    expect(parseSiteEntry("*.example.com/login?next=1")).toBe("*.example.com")
  })

  it("takes a single-label host only with a scheme, a port or a loopback name", () => {
    expect(parseSiteEntry("nas")).toBeNull()
    expect(parseSiteEntry("http://nas/")).toBe("nas")
    expect(parseSiteEntry("nas:5000")).toBe("nas")
    expect(parseSiteEntry("localhost")).toBe("localhost")
  })

  it("keeps an IPv6 address in brackets, as a page's host has it", () => {
    expect(parseSiteEntry("http://[::1]:3000/login")).toBe("[::1]")
    expect(parseSiteEntry("[::1]")).toBe("[::1]")
  })

  it("takes no text that names no site", () => {
    expect(parseSiteEntry("not a host")).toBeNull()
    expect(parseSiteEntry("(", true)).toBeNull()
    expect(parseSiteEntry("*")).toBeNull()
    expect(parseSiteEntry("")).toBeNull()
  })
})

describe("siteEntriesFrom", () => {
  it("keeps password options and vaults only when they are whole and in range", () => {
    const short = { ...defaultGeneratorOptions, length: 12, symbols: false }
    const read = siteEntriesFrom(
      [
        {
          site: "a.example",
          rules: [],
          behavior: {
            generator: { ...short, note: "from a file" },
            vaults: ["bitwarden", "apple"],
          },
        },
        {
          site: "b.example",
          rules: [],
          behavior: {
            generator: { ...short, length: 2 },
            vaults: [],
            askUpdate: "no",
          },
        },
        {
          site: "c.example",
          rules: [],
          behavior: {
            generator: {
              ...short,
              upper: false,
              lower: false,
              digits: false,
            },
          },
        },
      ],
      [],
    )
    expect(read).toEqual([
      site("a.example", { generator: short, vaults: ["bitwarden", "apple"] }),
      site("b.example", {}),
      site("c.example", {}),
    ])
  })

  it("keeps a site that a page's IPv6 host gives", () => {
    const quiet = withoutSavePrompt([], new URL("http://[::1]:3000/").hostname)
    expect(siteEntriesFrom(quiet, [])).toEqual(quiet)
    expect(behaviorForHost(quiet, [], "[::1]").behavior).toEqual({
      askSave: false,
      askUpdate: false,
    })
  })
})
