import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { updateSettings } from "@/lib/settings"
import { VaultError } from "../types"
import { AppleProvider } from "./apple-provider"
import type { SiteListing } from "./helper-api"
import { loginId } from "./listing"
import { Cmd, type HelperCapabilities } from "./protocol"

/** A provider whose helper lists what `listingOf` gives for each host; nothing reaches a real helper. */
function providerListing(
  listingOf: (host: string) => SiteListing,
  capabilities: HelperCapabilities = {},
) {
  const apple = new AppleProvider()
  const listLogins = vi
    .spyOn(apple.api, "listLogins")
    .mockImplementation(async (host) => listingOf(host))
  const saveLogin = vi.spyOn(apple.api, "saveLogin").mockResolvedValue()
  const saveLoginAskingForUsername = vi
    .spyOn(apple.api, "saveLoginAskingForUsername")
    .mockResolvedValue()
  const changeLogin = vi.spyOn(apple.api, "changeLogin").mockResolvedValue()
  const codeEntries = vi.spyOn(apple.api, "listCodes").mockResolvedValue([])
  vi.spyOn(apple.helper, "capabilities", "get").mockReturnValue(capabilities)
  return {
    apple,
    listLogins,
    saveLogin,
    saveLoginAskingForUsername,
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
    vi.spyOn(apple.helper, "capabilities", "get").mockReturnValue({
      canFillOneTimeCodes: true,
    })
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
    vi.spyOn(apple.helper, "capabilities", "get").mockReturnValue({
      canFillOneTimeCodes: true,
    })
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
      async (_site, username) => `password of ${username}`,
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
      async (site) => `password of ${site}`,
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
    fake.saveLoginAskingForUsername.mockImplementation(store)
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
    expect(listLogins.mock.calls.map(([host]) => host)).toEqual(["192.168.1.1"])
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
    const { apple, saveLogin, saveLoginAskingForUsername } = saving(
      ["someone"],
      ["someone"],
    )
    expect(await saveOutcome(apple, "  ")).toBe("apple.saveUnconfirmed")
    expect(saveLoginAskingForUsername).toHaveBeenCalledWith("example.com", "pw")
    expect(saveLogin).not.toHaveBeenCalled()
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
  ): Promise<string> {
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
    expect(await updateOutcome(apple, "new")).toBe(
      loginId("new", "parent.example.com"),
    )
    expect(changeLogin).toHaveBeenCalledWith(
      { username: "old", site: "parent.example.com" },
      { username: "new", password: "new-pw" },
    )
    expect(listLogins.mock.calls.map(([host]) => host)).toEqual([
      "parent.example.com",
    ])
    expect(saveLogin).not.toHaveBeenCalled()
  })

  it("keeps the login's username when none is given", async () => {
    const { apple, changeLogin } = changing(["old"], ["old"])
    expect(await updateOutcome(apple, " ")).toBe(
      loginId("old", "parent.example.com"),
    )
    expect(changeLogin).toHaveBeenCalledWith(
      { username: "old", site: "parent.example.com" },
      { username: "old", password: "new-pw" },
    )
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
    expect(read).toHaveBeenCalledWith(host, "")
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
