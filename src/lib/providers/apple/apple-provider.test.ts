import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { updateSettings } from "@/lib/settings"
import { VaultError } from "../types"
import { AppleProvider } from "./apple-provider"
import type { SiteListing } from "./helper-api"
import { HelperCapabilities, type RawCapabilities } from "./helper-capabilities"
import { loginId } from "./listing"
import { Cmd } from "./protocol"

/** A provider whose helper lists what `listingOf` gives for each host; nothing reaches a real helper. */
function providerListing(
  listingOf: (host: string) => SiteListing,
  capabilities: RawCapabilities = {},
) {
  const apple = new AppleProvider()
  const listLogins = vi
    .spyOn(apple.api, "listLogins")
    .mockImplementation(async (host) => listingOf(host))
  const saveLogin = vi.spyOn(apple.api, "saveLogin").mockResolvedValue()
  const changeLogin = vi.spyOn(apple.api, "changeLogin").mockResolvedValue()
  const codeEntries = vi.spyOn(apple.api, "listCodes").mockResolvedValue([])
  vi.spyOn(apple.helper, "capabilities", "get").mockReturnValue(
    new HelperCapabilities(capabilities),
  )
  return {
    apple,
    listLogins,
    saveLogin,
    changeLogin,
    codeEntries,
  }
}

/** A listing with one login per username, each saved for its own site. */
function listing(...logins: [username: string, site: string][]): SiteListing {
  return {
    logins: logins.map(([username, site]) => ({
      username,
      site,
      sites: [site],
    })),
    neverSaved: false,
  }
}

describe("AppleProvider.canSave", () => {
  const apple = new AppleProvider()
  const canSave = (url: string) => apple.canSave(new URL(url))

  it("accepts any host name, local and reserved ones too", () => {
    expect(canSave("https://github.com/login")).toBe(true)
    expect(canSave("http://localhost:8787/")).toBe(true)
    expect(canSave("http://printer.local/")).toBe(true)
    expect(canSave("http://192.168.1.1:8080/")).toBe(true)
    expect(canSave("http://intranet/")).toBe(true)
  })

  it("refuses an IPv6 address, which is not a host name", () => {
    expect(canSave("http://[::1]:3000/")).toBe(false)
  })
})

describe("AppleProvider.logins", () => {
  beforeEach(() => fakeBrowser.reset())

  it("counts only accepted duplicates and reports a failed code lookup without exposing entries", async () => {
    await updateSettings({
      equivalentDomains: [["example.com", "example.org"]],
    })
    const { apple, codeEntries } = providerListing((host) =>
      host === "example.com"
        ? listing(["same", "example.org"])
        : listing(
            ["same", "example.org"],
            ["other", "example.org"],
            ["unrelated", "example.net"],
          ),
    )
    codeEntries.mockRejectedValueOnce(new Error("synthetic"))
    const trace = { id: 12, result: {} }
    const page = new URL("https://example.com/login")
    const logins = await apple.logins("apple", page, { trace })
    expect(logins.map(({ username, hasCode }) => [username, hasCode])).toEqual([
      ["same", false],
      ["other", false],
    ])
    expect(trace.result).toStrictEqual({
      hosts: 2,
      candidates: 4,
      siteFiltered: 1,
      duplicates: 1,
      differentSiteDuplicates: 0,
      portCollisions: 0,
      skippedHosts: 0,
      secondaryHostMatches: 0,
      codeLookupFailed: true,
    })
  })

  it("associates only the first caller with shared login and code requests", async () => {
    const apple = new AppleProvider()
    vi.spyOn(apple.helper, "ensureConnected").mockResolvedValue()
    vi.spyOn(apple.helper, "capabilities", "get").mockReturnValue(
      new HelperCapabilities({ canFillOneTimeCodes: true }),
    )
    const pending = Promise.withResolvers<Record<string, unknown>>()
    const query = vi
      .spyOn(apple.helper, "query")
      .mockReturnValue(pending.promise)
    const first = { id: 11, result: {} }
    const second = { id: 12, result: {} }
    const page = new URL("https://example.test/login")
    const requests = [first, second].map((trace) =>
      apple.logins("apple", page, { trace }),
    )
    await vi.waitFor(() => expect(query).toHaveBeenCalledTimes(2))
    pending.resolve({ STATUS: 3, Entries: [null, { USR: "stale" }] })
    await Promise.all(requests)
    expect(
      query.mock.calls.map(([request]) => request.cmd).sort((a, b) => a - b),
    ).toEqual([Cmd.GetLoginNamesForUrl, Cmd.GetOneTimeCodes])
    for (const [request, body, options] of query.mock.calls) {
      expect(request).not.toHaveProperty("parentId")
      expect(body).not.toHaveProperty("parentId")
      expect(options).toStrictEqual({ timeoutMs: 15_000, parentId: first.id })
    }
    const counts = {
      hosts: 1,
      skippedHosts: 0,
      candidates: 0,
      siteFiltered: 0,
      duplicates: 0,
      listed: 0,
      invalidEntries: 0,
      neverSavedEntries: 0,
      emptyUsernames: 0,
    }
    expect(first.result).toStrictEqual(counts)
    expect(second.result).toStrictEqual({ ...counts, sharedRequests: 2 })
  })

  it("combines array and legacy listing counts without reading secret fields", async () => {
    await updateSettings({
      equivalentDomains: [["example.com", "example.org"]],
    })
    const apple = new AppleProvider()
    const secret = vi.fn(() => {
      throw new Error("Unexpected field access")
    })
    const account = Object.defineProperties(
      { USR: "", sites: ["example.com"] },
      {
        PWD: { get: secret },
        code: { get: secret },
        token: { get: secret },
      },
    )
    vi.spyOn(apple.helper, "query").mockImplementation(async ({ url }) =>
      url === "example.com"
        ? {
            STATUS: 0,
            Entries: [
              null,
              { USR: 0 },
              { USR: "Passwords not saved" },
              account,
            ],
            Entry_0: null,
          }
        : {
            STATUS: 0,
            Entry_0: { USR: "", sites: ["example.org"] },
            Entry_4: "invalid",
            Entry_10: { USR: "Passwords not saved" },
            Entry_count: 3,
          },
    )
    const trace = { id: 1, result: {} }
    const logins = await apple.logins(
      "apple",
      new URL("https://example.com/"),
      { trace, withoutCodes: true },
    )
    expect(logins).toHaveLength(2)
    expect(secret).not.toHaveBeenCalled()
    expect(trace.result).toStrictEqual({
      hosts: 2,
      skippedHosts: 0,
      listed: 7,
      invalidEntries: 3,
      neverSavedEntries: 2,
      emptyUsernames: 2,
      candidates: 2,
      duplicates: 0,
      siteFiltered: 0,
      secondaryHostMatches: 0,
    })
  })

  it("distinguishes port collisions and counts secondary hosts only on retained entries", async () => {
    const apple = new AppleProvider()
    const entries = [
      "example.test:8000",
      "example.test:8001",
      "example.test:8000",
      "example.test:8000/other",
    ].map((site) => ({ USR: "fixture", sites: [site, "192.0.2.1:9000"] }))
    vi.spyOn(apple.helper, "query").mockResolvedValue({
      STATUS: 0,
      Entries: entries,
    })
    const trace = { id: 2, result: {} }
    const logins = await apple.logins("apple", new URL("https://192.0.2.1/"), {
      trace,
      withoutCodes: true,
    })
    expect(logins).toHaveLength(1)
    expect(trace.result).toStrictEqual({
      hosts: 1,
      skippedHosts: 0,
      listed: 4,
      invalidEntries: 0,
      neverSavedEntries: 0,
      emptyUsernames: 0,
      candidates: 4,
      siteFiltered: 0,
      duplicates: 3,
      differentSiteDuplicates: 2,
      portCollisions: 1,
      secondaryHostMatches: 1,
    })
  })

  it("leaves reply counters absent when no host can be queried", async () => {
    const apple = new AppleProvider()
    const query = vi
      .spyOn(apple.helper, "query")
      .mockResolvedValue({ STATUS: 3 })
    const trace = { id: 3, result: {} }
    await apple.logins("apple", new URL("https://[::1]/"), {
      trace,
      withoutCodes: true,
    })
    expect(query).not.toHaveBeenCalled()
    expect(trace.result).toStrictEqual({
      hosts: 0,
      skippedHosts: 1,
      candidates: 0,
      siteFiltered: 0,
      duplicates: 0,
    })
  })

  it("shares numeric counts with a traced caller joining an untraced request", async () => {
    const apple = new AppleProvider()
    const reply = Promise.withResolvers<Record<string, unknown>>()
    const query = vi.spyOn(apple.helper, "query").mockReturnValue(reply.promise)
    const trace = { id: 4, result: {} }
    const first = apple.api.listLogins("example.test")
    const joined = apple.api.listLogins("example.test", { trace })
    reply.resolve({ STATUS: 0, Entries: [null, { USR: "" }] })
    await Promise.all([first, joined])
    expect(query).toHaveBeenCalledOnce()
    expect(query.mock.calls[0]?.[2]).toStrictEqual({ timeoutMs: 15_000 })
    expect(trace.result).toStrictEqual({
      sharedRequests: 1,
      listed: 2,
      invalidEntries: 1,
      neverSavedEntries: 0,
      emptyUsernames: 1,
    })
  })

  it("keeps null PWD logins without guessing a passkey or issuing a password read", async () => {
    const apple = new AppleProvider()
    const page = new URL("https://example.test/login")
    const sites = [page.hostname]
    const query = vi.spyOn(apple.helper, "query").mockResolvedValue({
      STATUS: 0,
      Entries: [
        { USR: "demo", PWD: null, sites },
        { USR: "listed", PWD: "Not Included", sites },
      ],
    })
    vi.spyOn(apple.api, "listCodes").mockResolvedValue([])
    const logins = await apple.logins("apple", page)
    expect(logins.map((login) => login.username)).toEqual(["demo", "listed"])
    const id = loginId("demo", page.hostname)
    const details = await apple.details("apple", id, page)
    expect(details).not.toHaveProperty("hasPasskey")
    expect(query.mock.calls.map(([request]) => request.cmd)).toEqual([
      Cmd.GetLoginNamesForUrl,
      Cmd.GetLoginNamesForUrl,
    ])
  })

  it("lists the logins of sites the settings make equivalent to the page's", async () => {
    await updateSettings({
      equivalentDomains: [["example.com", "www.example.org"]],
    })
    const listings: Record<string, SiteListing> = {
      "accounts.example.com": listing(["me", "example.com"]),
      "example.org": listing(["me", "example.com"], ["other", "example.org"]),
    }
    const { apple, listLogins } = providerListing(
      (host) => listings[host] ?? listing(),
    )
    const logins = await apple.logins(
      "apple",
      new URL("https://accounts.example.com/login"),
    )
    expect(listLogins.mock.calls.map(([host]) => host)).toEqual([
      "accounts.example.com",
      "example.org",
    ])
    expect(logins.map((login) => [login.username, login.host])).toEqual([
      ["me", "example.com"],
      ["other", "example.org"],
    ])
  })

  it("matches equivalent sites by hostname even for ports, full URLs and secondary sites", async () => {
    await updateSettings({
      equivalentDomains: [["example.com", "example.org"]],
    })
    const apple = new AppleProvider()
    const sites = [
      ["example.org:8443"],
      ["https://login.example.org/signin"],
      ["other.test", "https://example.org:9443/"],
      ["example.org.other.test"],
      ["https://example.org@other.test/"],
    ]
    vi.spyOn(apple.helper, "query").mockImplementation(async ({ url }) => ({
      STATUS: 0,
      Entries:
        url === "example.org"
          ? sites.map((addresses, i) => ({ USR: String(i), sites: addresses }))
          : [],
    }))
    const trace = { id: 1, result: {} }
    const rows = await apple.logins("apple", new URL("https://example.com"), {
      withoutCodes: true,
      trace,
    })
    expect(rows.map((row) => row.username)).toEqual(["0", "1", "2"])
    expect(trace.result).toMatchObject({ siteFiltered: 2, duplicates: 0 })
  })

  it("keeps a login whose secondary site is the page host", async () => {
    const { apple } = providerListing((host) =>
      host === "192.0.2.10"
        ? {
            logins: [
              {
                username: "test-user",
                site: "example.test",
                sites: ["example.test", "192.0.2.10"],
              },
            ],
            neverSaved: false,
          }
        : listing(),
    )
    const [login] = await apple.logins("apple", new URL("http://192.0.2.10/"))
    expect(login).toMatchObject({
      username: "test-user",
      host: "example.test",
      hosts: ["example.test", "192.0.2.10"],
    })
  })

  it("lists no logins of other sites under a public suffix an equivalent group names", async () => {
    await updateSettings({ equivalentDomains: [["ts.net", "example.cc"]] })
    const listings: Record<string, SiteListing> = {
      "ts.net": listing(["neighbor", "vault.alpha.ts.net"], ["own", "ts.net"]),
    }
    const { apple } = providerListing((host) => listings[host] ?? listing())
    const logins = await apple.logins(
      "apple",
      new URL("https://vault.example.cc/"),
    )
    expect(logins.map((login) => login.username)).toEqual(["own"])
  })

  it("lists only the logins of a subdomain Apple's list shares, not its parent domain's", async () => {
    const listings: Record<string, SiteListing> = {
      "shop.univision.com": listing(
        ["shopper", "shop.univision.com"],
        ["viewer", "univision.com"],
      ),
    }
    const { apple } = providerListing((host) => listings[host] ?? listing())
    const logins = await apple.logins("apple", new URL("https://meh.com/"))
    expect(logins.map((login) => [login.username, login.host])).toEqual([
      ["shopper", "shop.univision.com"],
    ])
  })

  it("marks the logins that have a one-time code", async () => {
    const { apple, codeEntries } = providerListing(() =>
      listing(["me", "example.com"], ["other", "example.com"]),
    )
    codeEntries.mockResolvedValue([{ username: "me", domain: "example.com" }])
    const logins = await apple.logins(
      "apple",
      new URL("https://example.com/login"),
    )
    expect(logins.map((login) => [login.username, login.hasCode])).toEqual([
      ["me", true],
      ["other", false],
    ])
  })

  it("marks a login by its own entry, port included, and not by a subdomain's", async () => {
    const { apple, codeEntries } = providerListing(() =>
      listing(
        ["me", "nas.example.com"],
        ["me", "ha.nas.example.com"],
        ["me", "example.com"],
      ),
    )
    codeEntries.mockResolvedValue([
      { username: "me", domain: "nas.example.com:8443" },
      { username: "me", domain: "ha.nas.example.com" },
    ])
    const logins = await apple.logins(
      "apple",
      new URL("https://nas.example.com/"),
    )
    expect(logins.map((login) => [login.host, login.hasCode])).toEqual([
      ["nas.example.com", true],
      ["ha.nas.example.com", true],
      ["example.com", false],
    ])
  })

  it("does not ask for codes when the caller does not show them", async () => {
    const { apple, codeEntries } = providerListing(() =>
      listing(["me", "example.com"]),
    )
    const page = new URL("https://example.com/login")
    const logins = await apple.logins("apple", page, { withoutCodes: true })
    expect(logins.map((login) => login.username)).toEqual(["me"])
    expect(codeEntries).not.toHaveBeenCalled()
  })

  it("still lists the logins when the code listing fails", async () => {
    const { apple, codeEntries } = providerListing(() =>
      listing(["me", "example.com"]),
    )
    codeEntries.mockRejectedValue(new Error("no answer"))
    const logins = await apple.logins("apple", new URL("https://example.com/"))
    expect(logins.map((login) => [login.username, login.hasCode])).toEqual([
      ["me", false],
    ])
  })
})

describe("Apple services sharing a host and username", () => {
  const page = new URL("https://localhost:8443/login")
  const account = { USR: "demo", sites: ["localhost"] }
  const a = { ...account, customTitle: "Mail" }
  const b = { ...account, customTitle: "Files" }

  beforeEach(() => fakeBrowser.reset())

  function services(listed = [a, b], passwords: object[] = []) {
    const apple = new AppleProvider()
    const query = vi
      .spyOn(apple.helper, "query")
      .mockImplementation(async ({ cmd }) => ({
        STATUS: 0,
        Entries: cmd === Cmd.GetLoginNamesForUrl ? listed : passwords,
      }))
    vi.spyOn(apple.api, "listCodes").mockResolvedValue([
      { username: "demo", domain: "localhost" },
    ])
    return { apple, query }
  }

  it("merges only repeated services and retains the same selection across reordering", async () => {
    const entries = [a, b, a]
    const { apple } = services(entries, [
      { ...b, PWD: "selected" },
      { ...a, PWD: "other" },
    ])
    const trace = { id: 1, result: {} }
    const rows = await apple.logins("apple", page, { trace })
    expect(rows.map((row) => row.title)).toEqual(["Mail", "Files"])
    expect(trace.result).toMatchObject({ candidates: 3, duplicates: 1 })
    expect(new Set(rows.map((row) => row.id)).size).toBe(2)
    const id = rows[1]?.id ?? ""
    entries.splice(0, 3, b, a)
    const { logins } = await apple.search("apple", page.host)
    expect(logins[0]?.id).toBe(id)
    for (const context of [page, null]) {
      expect(await apple.details("apple", id, context)).toMatchObject({
        name: "Files",
        hasCode: false,
        canUpdatePassword: false,
      })
      expect(await apple.credential("apple", id, context)).toEqual({
        username: "demo",
        password: "selected",
      })
    }
  })

  it("rejects a stale selection before requesting a password", async () => {
    const entries = [a, b]
    const { apple, query } = services(entries)
    const [row] = await apple.logins("apple", page)
    entries.shift()
    const [remaining] = await apple.logins("apple", page)
    expect(remaining?.id).toBe(loginId("demo", "localhost"))
    for (const context of [page, null]) {
      await expect(
        apple.credential("apple", row?.id ?? "", context),
      ).rejects.toMatchObject({ code: "notFound" })
    }
    expect(
      query.mock.calls.every(
        ([request]) => request.cmd === Cmd.GetLoginNamesForUrl,
      ),
    ).toBe(true)
  })

  it("requires one matching service in the password reply", async () => {
    const match = { ...a, PWD: "fixture" }
    for (const reply of [
      [],
      [a],
      [{ ...account, PWD: "fixture" }],
      [{ ...b, PWD: "fixture" }],
      [{ ...match, USR: "other" }],
      [{ ...match, sites: ["other.example", "localhost"] }],
      [match, match],
    ]) {
      const { apple } = services([a, b], reply)
      const [row] = await apple.logins("apple", page)
      await expect(
        apple.credential("apple", row?.id ?? "", page),
      ).rejects.toMatchObject({ code: "apple.passwordMismatch" })
    }
  })

  it("ranks an exact port first and confirms it when titles coincide", async () => {
    const first = { ...a, sites: ["localhost:9443"] }
    const second = { ...a, sites: ["localhost:8443"] }
    const passwords = [
      { ...first, PWD: "other" },
      { ...second, PWD: "selected" },
    ]
    const { apple } = services([first, second], passwords)
    const [row, other] = await apple.logins("apple", page)
    expect(row?.title).toContain("8443")
    expect(other?.title).toContain("9443")
    const id = row?.id ?? ""
    expect((await apple.credential("apple", id, page)).password).toBe(
      "selected",
    )
    passwords.pop()
    await expect(apple.credential("apple", id, page)).rejects.toMatchObject({
      code: "apple.passwordMismatch",
    })
  })

  it("does not attach a deferred code or send an ambiguous save or update", async () => {
    const { apple, query } = services()
    const [row] = await apple.logins("apple", page, { withoutCodes: true })
    expect(row).toMatchObject({ hasCode: false, canUpdatePassword: false })
    const id = row?.id ?? ""
    const login = { url: page, username: "demo", password: "fixture" }
    await expect(apple.oneTimeCode("apple", id, page)).rejects.toMatchObject({
      code: "apple.ambiguousCode",
    })
    for (const target of [id, loginId("demo", "localhost")])
      await expect(apple.update("apple", target, login)).rejects.toMatchObject({
        code: "apple.passwordMismatch",
      })
    await expect(apple.save("apple", login)).rejects.toMatchObject({
      code: "apple.passwordMismatch",
    })
    expect(
      query.mock.calls.every(
        ([request]) => request.cmd === Cmd.GetLoginNamesForUrl,
      ),
    ).toBe(true)
  })
})

describe("AppleProvider.search", () => {
  beforeEach(() => fakeBrowser.reset())

  it("searches an IPv4 address as a website", async () => {
    const { apple, listLogins } = providerListing((host) =>
      host === "192.0.2.10" ? listing(["test-user", "192.0.2.10"]) : listing(),
    )
    const result = await apple.search("apple", "192.0.2.10")
    expect(result.logins.map((login) => login.username)).toEqual(["test-user"])
    expect(listLogins.mock.calls[0]?.[0]).toBe("192.0.2.10")
  })

  it("accepts a local address with a port", async () => {
    const { apple, listLogins } = providerListing((host) =>
      host === "192.0.2.10" ? listing(["test-user", "192.0.2.10"]) : listing(),
    )
    const result = await apple.search("apple", "192.0.2.10:8080")
    expect(result.logins.map((login) => login.username)).toEqual(["test-user"])
    expect(listLogins.mock.calls[0]?.[0]).toBe("192.0.2.10")
  })

  it("finds an address when the saved site includes a port", async () => {
    const apple = new AppleProvider()
    vi.spyOn(apple.helper, "ensureConnected").mockResolvedValue()
    vi.spyOn(apple.helper, "query").mockResolvedValue({
      STATUS: 0,
      Entries: [{ USR: "test-user", sites: ["192.0.2.10:8881"] }],
    })
    const { logins } = await apple.search("apple", "192.0.2.10")
    expect(logins).toMatchObject([
      { id: loginId("test-user", "192.0.2.10"), host: "192.0.2.10" },
    ])
  })

  it("keeps both logins when a username and a secondary IP address are shared", async () => {
    const apple = new AppleProvider()
    const hosts = ["first.example.test", "second.example.test"]
    vi.spyOn(apple.helper, "ensureConnected").mockResolvedValue()
    vi.spyOn(apple.helper, "query").mockResolvedValue({
      STATUS: 0,
      Entries: hosts.map((host) => ({
        USR: "test-user",
        sites: [host, "192.0.2.10:8881"],
      })),
    })
    const { logins } = await apple.search("apple", "192.0.2.10")
    expect(logins).toMatchObject(
      hosts.map((host) => ({
        id: loginId("test-user", host),
        host,
        hosts: [host, "192.0.2.10"],
      })),
    )
  })

  it("does not treat arbitrary search text as a website", async () => {
    const { apple, listLogins } = providerListing(() => listing())
    for (const query of ["router password", "sample@example.test"]) {
      expect(await apple.search("apple", query)).toEqual({ logins: [] })
    }
    expect(listLogins).not.toHaveBeenCalled()
  })
})

describe("AppleProvider reading what a menu offered", () => {
  it("asks for the password and the code without listing them again", async () => {
    const apple = new AppleProvider()
    const saved = { sites: ["example.com"], domain: "example.com" }
    const entry = {
      ...saved,
      USR: "me",
      PWD: "pw",
      username: "me",
      code: "123",
    }
    vi.spyOn(apple.helper, "ensureConnected").mockResolvedValue()
    vi.spyOn(apple.helper, "capabilities", "get").mockReturnValue(
      new HelperCapabilities({ canFillOneTimeCodes: true }),
    )
    const query = vi
      .spyOn(apple.helper, "query")
      .mockResolvedValue({ STATUS: 0, Entries: [{ ...entry, source: "totp" }] })
    const page = new URL("https://example.com/login")
    const frame = { tabId: 1, frameId: 0 }
    const [login] = await apple.logins("apple", page, { withoutCodes: true })
    const [code] = await apple.codeLogins("apple", page, frame)
    query.mockClear()

    expect(await apple.username("apple", login?.id ?? "", page)).toBe("me")
    expect(await apple.credential("apple", login?.id ?? "", page)).toEqual({
      username: "me",
      password: "pw",
    })
    expect(
      await apple.oneTimeCode("apple", code?.id ?? "", page, frame),
    ).toEqual({ code: "123" })
    expect(query.mock.calls.map(([request]) => request.cmd)).toEqual([
      Cmd.GetPasswordForLoginName,
      Cmd.DidFillOneTimeCode,
    ])
  })

  it("lists again for a login or code the Passwords app got since", async () => {
    fakeBrowser.reset()
    const apple = new AppleProvider()
    const users = ["first"]
    vi.spyOn(apple.helper, "ensureConnected").mockResolvedValue()
    vi.spyOn(apple.helper, "capabilities", "get").mockReturnValue(
      new HelperCapabilities({ canFillOneTimeCodes: true }),
    )
    vi.spyOn(apple.helper, "query").mockImplementation(async () => ({
      STATUS: 0,
      Entries: users.map((user) => ({
        USR: user,
        username: user,
        sites: ["example.com"],
        domain: "example.com",
        source: "totp",
        PWD: `password of ${user}`,
        code: `code of ${user}`,
      })),
    }))
    vi.spyOn(apple.api, "readPassword").mockImplementation(
      async ({ username }) => `password of ${username}`,
    )
    vi.spyOn(apple.api, "readCode").mockImplementation(
      async (_page, _frames, { username }) => `code of ${username}`,
    )
    const read = async (user: string) => ({
      login: await apple.credential(
        "apple",
        loginId(user, "example.com"),
        null,
      ),
      code: await apple.oneTimeCode(
        "apple",
        loginId(user, "example.com"),
        null,
      ),
    })
    await read("first")
    users.push("second")
    expect(await read("second")).toEqual({
      login: { username: "second", password: "password of second" },
      code: { code: "code of second" },
    })
  })

  it("reads the login picked in the popup though one listed elsewhere is saved for its site too", async () => {
    const { apple } = providerListing(() => ({
      logins: [
        {
          username: "me",
          site: "example.org",
          sites: ["example.org", "vault.example.com"],
        },
        {
          username: "me",
          site: "vault.example.com",
          sites: ["vault.example.com"],
        },
      ],
      neverSaved: false,
    }))
    vi.spyOn(apple.api, "readPassword").mockImplementation(
      async ({ site }) => `password of ${site}`,
    )
    const id = loginId("me", "vault.example.com")
    expect(await apple.credential("apple", id, null)).toEqual({
      username: "me",
      password: "password of vault.example.com",
    })
  })

  it("asks a helper that does not answer only once", async () => {
    const { apple, listLogins, codeEntries } = providerListing(() => listing())
    const silent = new VaultError("No answer", "apple.unavailable")
    listLogins.mockRejectedValue(silent)
    codeEntries.mockRejectedValue(silent)
    const id = loginId("me", "example.com")
    await expect(apple.credential("apple", id, null)).rejects.toBe(silent)
    await expect(apple.oneTimeCode("apple", id, null)).rejects.toBe(silent)
    expect(listLogins).toHaveBeenCalledTimes(1)
    expect(codeEntries).toHaveBeenCalledTimes(1)
  })
})

describe("AppleProvider.oneTimeCode", () => {
  /** A provider whose helper lists these code entries and reads each entry's domain as its code. */
  function providerCoding(...domains: string[]) {
    const { apple, codeEntries } = providerListing(() => listing())
    codeEntries.mockResolvedValue(
      domains.map((domain) => ({ username: "me", domain })),
    )
    const readCode = vi
      .spyOn(apple.api, "readCode")
      .mockImplementation(async (_page, _frames, entry) => entry.domain)
    return { apple, readCode }
  }

  const codeOf = async (
    apple: AppleProvider,
    site: string,
    page: URL | null = null,
  ) => (await apple.oneTimeCode("apple", loginId("me", site), page)).code

  it("reads a login's own code, under the port its website keeps, and not a subdomain login's", async () => {
    const { apple } = providerCoding(
      "nas.example.com:8443",
      "ha.nas.example.com",
    )
    expect(await codeOf(apple, "nas.example.com")).toBe("nas.example.com:8443")
    expect(await codeOf(apple, "ha.nas.example.com")).toBe("ha.nas.example.com")
  })

  it("reads no code for a login whose subdomain or parent domain alone has one", async () => {
    const { apple, readCode } = providerCoding("ha.nas.example.com")
    for (const site of ["nas.example.com", "x.ha.nas.example.com"]) {
      await expect(codeOf(apple, site)).rejects.toMatchObject({
        code: "noCode",
      })
    }
    expect(readCode).not.toHaveBeenCalled()
  })

  it("reads the entry a menu's ID names by its domain", async () => {
    const { apple } = providerCoding("nas.example.com", "nas.example.com:8443")
    const page = new URL("https://nas.example.com:8443/")
    expect(await codeOf(apple, "nas.example.com:8443", page)).toBe(
      "nas.example.com:8443",
    )
    expect(await codeOf(apple, "nas.example.com", page)).toBe("nas.example.com")
  })

  it("reads no code when several entries may be the login's", async () => {
    const { apple, readCode } = providerCoding(
      "nas.example.com:8443",
      "nas.example.com:5001",
    )
    await expect(codeOf(apple, "nas.example.com")).rejects.toMatchObject({
      code: "apple.ambiguousCode",
    })
    expect(readCode).not.toHaveBeenCalled()
  })
})

describe("AppleProvider.keepsLoginsFor", () => {
  const page = new URL("https://github.com/login")

  it("asks the helper only while it waits for pairing", async () => {
    const apple = new AppleProvider()
    const keepsLogins = vi
      .spyOn(apple.api, "keepsLogins")
      .mockResolvedValue(true)
    const state = vi.spyOn(apple.helper, "getState")
    state.mockReturnValue({ phase: "unpaired" })
    expect(await apple.keepsLoginsFor("apple", page)).toBe(true)
    state.mockReturnValue({ phase: "disabled" })
    expect(await apple.keepsLoginsFor("apple", page)).toBe(false)
    expect(keepsLogins).toHaveBeenCalledOnce()
  })
})

describe("AppleProvider.findExisting", () => {
  const page = new URL("https://panel.example.com/")

  it("only offers an update for the matching website, even when a parent login comes first", async () => {
    const { apple } = providerListing(() =>
      listing(["me", "example.com"], ["me", page.hostname]),
    )
    expect(await apple.findExisting("apple", page, " me ")).toMatchObject({
      loginId: loginId("me", page.hostname),
    })
  })

  it("finds a login of a www page under the bare domain macOS keeps it for", async () => {
    const { apple } = providerListing(() => listing(["me", "example.com"]))
    const wwwPage = new URL("https://www.example.com/")
    expect(await apple.findExisting("apple", wwwPage, "me")).toMatchObject({
      loginId: loginId("me", "example.com"),
    })
  })

  it("does not look up a bare domain under www", async () => {
    const { apple } = providerListing(() => listing(["me", "www.example.com"]))
    const barePage = new URL("https://example.com/")
    expect(await apple.findExisting("apple", barePage, "me")).toBeNull()
  })

  it("prefers the login saved for the exact host over one that differs by www", async () => {
    const { apple } = providerListing(() =>
      listing(["me", "example.com"], ["me", "www.example.com"]),
    )
    for (const host of ["example.com", "www.example.com"]) {
      const existing = await apple.findExisting(
        "apple",
        new URL(`https://${host}/`),
        "me",
      )
      expect(existing?.loginId).toBe(loginId("me", host))
    }
  })

  it("does not choose between two logins for the same account and website", async () => {
    const { apple } = providerListing(() =>
      listing(["me", page.hostname], ["me", page.hostname]),
    )
    await expect(apple.findExisting("apple", page, "me")).rejects.toMatchObject(
      {
        code: "apple.passwordMismatch",
      },
    )
  })
})

describe("AppleProvider.save", () => {
  const url = new URL("https://example.com/")

  /** A helper whose listing turns from `before` into `after` once asked to save. */
  function saving(before: string[], after: string[], site = "example.com") {
    const listed = (usernames: string[]) =>
      listing(...usernames.map((name): [string, string] => [name, site]))
    let current = listed(before)
    const fake = providerListing(() => current, {
      canSaveAccountWithEmptyUserName: true,
    })
    const store = async () => {
      current = listed(after)
    }
    fake.saveLogin.mockImplementation(store)
    fake.changeLogin.mockImplementation(store)
    return fake
  }

  async function saveOutcome(
    apple: AppleProvider,
    username: string,
    page: URL = url,
  ) {
    vi.useFakeTimers()
    try {
      const outcome = apple
        .save("apple", { url: page, username, password: "pw" })
        .then(
          () => "stored",
          (error: { code: string }) => error.code,
        )
      await vi.runAllTimersAsync()
      return await outcome
    } finally {
      vi.useRealTimers()
    }
  }

  it("does not confirm a named save from a row that already existed", async () => {
    const { apple } = saving(["demo"], ["demo"])
    expect(await saveOutcome(apple, "demo")).toBe("apple.saveUnconfirmed")
  })

  it("takes a new entry as stored when macOS asked for the user name", async () => {
    const { apple } = saving(["someone"], ["someone", "typed-on-the-mac"])
    expect(await saveOutcome(apple, "")).toBe("stored")
  })

  it("cannot tell an unchanged listing apart when no user name was sent", async () => {
    const { apple } = saving(["someone"], ["someone"])
    expect(await saveOutcome(apple, "")).toBe("apple.saveUnconfirmed")
  })

  it("saves a login for an address with a port under its host, which is all the helper stores", async () => {
    const { apple, listLogins, saveLogin } = saving([], ["me"], "192.168.1.1")
    const page = new URL("http://192.168.1.1:8080/login")
    expect(await saveOutcome(apple, "me", page)).toBe("stored")
    expect(saveLogin).toHaveBeenCalledWith("192.168.1.1", "me", "pw")
    expect(listLogins.mock.calls.map(([host]) => host)).toEqual([
      "192.168.1.1",
      "192.168.1.1",
    ])
  })

  it("confirms a save on a www page, which macOS lists under the bare domain", async () => {
    const { apple } = saving([], ["me"], "example.com")
    const page = new URL("https://www.example.com/login")
    expect(await saveOutcome(apple, "me", page)).toBe("stored")
  })

  it("does not confirm a bare domain save from a login under www", async () => {
    const { apple } = saving(["me"], ["me"], "www.example.com")
    expect(await saveOutcome(apple, "me")).toBe("apple.notSaved")
  })

  it("does not confirm a save from a matching username at the parent site", async () => {
    const { apple } = saving(["me"], ["me"])
    const page = new URL("https://panel.example.com/")
    expect(await saveOutcome(apple, "me", page)).toBe("apple.notSaved")
  })

  it("does not attribute an unrelated new login to the macOS username prompt", async () => {
    const { apple } = saving([], ["typed-on-the-mac"])
    const page = new URL("https://panel.example.com/")
    expect(await saveOutcome(apple, "", page)).toBe("apple.saveUnconfirmed")
  })

  it("takes a user name of only spaces as none, which macOS asks for", async () => {
    const { apple, saveLogin } = saving(["someone"], ["someone"])
    expect(await saveOutcome(apple, "  ")).toBe("apple.saveUnconfirmed")
    expect(saveLogin).toHaveBeenCalledExactlyOnceWith("example.com", "", "pw")
  })

  it("refuses a login without a password before asking the helper", async () => {
    const { apple, listLogins, saveLogin } = saving([], ["me"])
    await expect(
      apple.save("apple", { url, username: "me", password: "" }),
    ).rejects.toMatchObject({ code: "apple.emptyPassword" })
    expect(listLogins).not.toHaveBeenCalled()
    expect(saveLogin).not.toHaveBeenCalled()
  })

  it("reports a named login the listing lacks as not stored", async () => {
    const { apple } = saving(["someone"], ["someone"])
    expect(await saveOutcome(apple, "me")).toBe("apple.notSaved")
  })
})

describe("AppleProvider.update", () => {
  /** A helper listing `before` for parent.example.com until a change makes it list `after`. */
  function changing(before: string[], after: string[]) {
    const listed = (usernames: string[]) =>
      listing(
        ...usernames.map((name): [string, string] => [
          name,
          "parent.example.com",
        ]),
      )
    let current = listed(before)
    const fake = providerListing(() => current)
    fake.changeLogin.mockImplementation(async () => {
      current = listed(after)
    })
    return fake
  }

  async function updateOutcome(
    apple: AppleProvider,
    username: string,
    site = "parent.example.com",
  ) {
    vi.useFakeTimers()
    try {
      const outcome = apple
        .update("apple", loginId("old", site), {
          url: new URL("https://accounts.example.com/"),
          username,
          password: "new-pw",
        })
        .catch((error: { code: string }) => error.code)
      await vi.runAllTimersAsync()
      return await outcome
    } finally {
      vi.useRealTimers()
    }
  }

  it("changes the login its ID names, on that login's site, to the username given", async () => {
    const { apple, changeLogin, listLogins, saveLogin } = changing(
      ["old"],
      ["new"],
    )
    expect(await updateOutcome(apple, "new")).toEqual({
      loginId: loginId("new", "parent.example.com"),
      confirmed: true,
    })
    expect(changeLogin).toHaveBeenCalledWith(
      { username: "old", site: "parent.example.com" },
      { username: "new", password: "new-pw" },
    )
    expect(listLogins.mock.calls.map(([host]) => host)).toEqual([
      "parent.example.com",
      "parent.example.com",
    ])
    expect(listLogins).toHaveBeenCalledBefore(changeLogin)
    expect(saveLogin).not.toHaveBeenCalled()
  })

  it("keeps the login's username when none is given", async () => {
    const { apple, changeLogin } = changing(["old"], ["old"])
    expect(await updateOutcome(apple, " ")).toEqual({
      loginId: loginId("old", "parent.example.com"),
      confirmed: false,
    })
    expect(changeLogin).toHaveBeenCalledWith(
      { username: "old", site: "parent.example.com" },
      { username: "old", password: "new-pw" },
    )
  })

  it("does not submit a rename over another existing login", async () => {
    const { apple, changeLogin } = changing(["old", "new"], ["new"])
    expect(await updateOutcome(apple, "new")).toBe("apple.passwordMismatch")
    expect(changeLogin).not.toHaveBeenCalled()
  })

  it("does not confirm a cancelled rename from a login on the www host", async () => {
    const { apple } = providerListing(() =>
      listing(["old", "parent.example.com"], ["new", "www.parent.example.com"]),
    )
    expect(await updateOutcome(apple, "new")).toBe("apple.usernameUnchanged")
  })

  it("requires the original www host when confirming a rename", async () => {
    const { apple } = providerListing(() =>
      listing(["old", "www.example.com"], ["new", "example.com"]),
    )
    expect(await updateOutcome(apple, "new", "www.example.com")).toBe(
      "apple.usernameUnchanged",
    )
  })

  it("reports a username the listing does not show as unchanged", async () => {
    const { apple } = changing(["old"], ["old"])
    expect(await updateOutcome(apple, "new")).toBe("apple.usernameUnchanged")
  })
})

describe("AppleProvider.details", () => {
  it("marks logins of public and local sites as supporting password updates", async () => {
    const { apple } = providerListing((host) =>
      host === "github.com"
        ? listing(["alice", "github.com"])
        : listing(["alice", "nas.local"]),
    )
    const [publicLogin] = await apple.logins(
      "apple",
      new URL("https://github.com/"),
    )
    const [localLogin] = await apple.logins(
      "apple",
      new URL("https://nas.local/"),
    )
    if (!publicLogin || !localLogin) throw new Error("Expected test logins")

    const publicDetails = await apple.details("apple", publicLogin.id, null)
    const localDetails = await apple.details("apple", localLogin.id, null)
    expect(publicDetails.editable).toBe(false)
    expect(publicDetails.canUpdatePassword).toBe(true)
    expect(localDetails.canUpdatePassword).toBe(true)
  })
})

describe("AppleProvider.credential", () => {
  it("refuses different passwords for the same username and IP on different ports", async () => {
    fakeBrowser.reset()
    const apple = new AppleProvider()
    const page = new URL("https://192.0.2.10:8881/")
    vi.spyOn(apple.helper, "query").mockImplementation(async ({ cmd }) => ({
      STATUS: 0,
      Entries: [8881, 8882].map((port) => ({
        USR: "test-user",
        sites: [`192.0.2.10:${port}`],
        ...(cmd === Cmd.GetPasswordForLoginName ? { PWD: `test-${port}` } : {}),
      })),
    }))
    const logins = await apple.logins("apple", page, { withoutCodes: true })
    expect(logins).toHaveLength(1)
    const [login] = logins
    if (!login) throw new Error("Expected a test login")
    for (const context of [page, null]) {
      await expect(
        apple.credential("apple", login.id, context),
      ).rejects.toMatchObject({
        code: "apple.passwordMismatch",
      })
    }
  })

  it("rechecks the selected host even when Passwords changes the order and format of its sites", async () => {
    fakeBrowser.reset()
    const apple = new AppleProvider()
    const host = "nas.example.test"
    const sites = [`${host}:8443`, "other.example.test"]
    vi.spyOn(apple.helper, "query").mockImplementation(async ({ cmd }) => {
      if (cmd === Cmd.GetLoginNamesForUrl)
        return { STATUS: 0, Entries: [{ USR: "", sites: [...sites] }] }
      return { STATUS: 0, Entries: [] }
    })
    const read = vi
      .spyOn(apple.api, "readPassword")
      .mockResolvedValue("selected")
    const [login] = await apple.logins("apple", new URL(`https://${host}/`))
    if (!login) throw new Error("Expected an unnamed login")
    expect(login.host).toBe(host)
    expect((await apple.details("apple", login.id, null)).uris).toEqual(sites)
    sites.splice(0, 2, "other.example.test", `https://${host}:8443/login`)
    await apple.credential("apple", login.id, null)
    expect(read.mock.calls.map(([key]) => key)).toEqual([
      { site: host, username: "" },
    ])
  })

  it("asks for no password when the selected host has disappeared or is ambiguous", async () => {
    const host = "nas.example.test"
    const { apple, listLogins } = providerListing(() =>
      listing(["", "example.test"]),
    )
    const read = vi.spyOn(apple.api, "readPassword")
    const id = loginId("", host)
    await expect(apple.credential("apple", id, null)).rejects.toMatchObject({
      code: "notFound",
    })
    listLogins.mockResolvedValue(listing(["", host], ["", host]))
    await expect(apple.credential("apple", id, null)).rejects.toMatchObject({
      code: "apple.passwordMismatch",
    })
    expect(read).not.toHaveBeenCalled()
  })

  it("reads the selected unnamed login from the popup after opening its details", async () => {
    fakeBrowser.reset()
    const apple = new AppleProvider()
    const host = "nas.example.test"
    const query = vi
      .spyOn(apple.helper, "query")
      .mockImplementation(async ({ cmd }) => {
        if (cmd === Cmd.GetLoginNamesForUrl)
          return {
            STATUS: 0,
            Entries: [
              { USR: "", sites: ["other.example.test"], customTitle: "Other" },
              { USR: "", sites: [host], customTitle: "Router" },
            ],
          }
        if (cmd === Cmd.GetPasswordForLoginName)
          return {
            STATUS: 0,
            Entries: [
              { USR: "", sites: ["other.example.test"], PWD: "unrelated" },
              { URL: "https://nas.example.test:8443/login", PWD: "selected" },
            ],
          }
        return { STATUS: 0, Entries: [] }
      })
    const logins = await apple.logins("apple", new URL("https://example.test"))
    const router = logins.find((login) => login.title === "Router")
    if (!router) throw new Error("Expected an unnamed test login")
    expect((await apple.details("apple", router.id, null)).username).toBe("")
    expect(await apple.credential("apple", router.id, null)).toEqual({
      username: "",
      password: "selected",
    })
    expect(query).toHaveBeenCalledWith(
      { cmd: Cmd.GetPasswordForLoginName, url: host },
      expect.objectContaining({ URL: host, USR: "" }),
      expect.anything(),
    )
  })

  it("gives a login without a password its user name and an empty password", async () => {
    const { apple } = providerListing(() => listing(["alice", "github.com"]))
    vi.spyOn(apple.api, "readPassword").mockResolvedValue(null)
    const page = new URL("https://github.com/login")
    const [login] = await apple.logins("apple", page)
    if (!login) throw new Error("Expected a test login")

    expect(await apple.credential("apple", login.id, page)).toEqual({
      username: "alice",
      password: "",
    })
  })
})

describe("AppleProvider.username", () => {
  it("gives the user name of a login listed for the page without reading its password", async () => {
    const { apple } = providerListing(() => listing(["alice", "github.com"]))
    const readPassword = vi.spyOn(apple.api, "readPassword")
    const page = new URL("https://github.com/login")
    const [login] = await apple.logins("apple", page)
    if (!login) throw new Error("Expected a test login")

    expect(await apple.username("apple", login.id, page)).toBe("alice")
    expect(readPassword).not.toHaveBeenCalled()
  })

  it("refuses a login the page's listing lacks", async () => {
    const { apple } = providerListing((host) =>
      host === "github.com" ? listing(["alice", "github.com"]) : listing(),
    )
    const [login] = await apple.logins(
      "apple",
      new URL("https://github.com/login"),
    )
    if (!login) throw new Error("Expected a test login")

    await expect(
      apple.username("apple", login.id, new URL("https://attacker.net/")),
    ).rejects.toMatchObject({ code: "notFound" })
  })
})
