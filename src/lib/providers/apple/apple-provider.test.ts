import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { updateSettings } from "@/lib/settings"
import { AppleProvider } from "./apple-provider"
import type { SiteListing } from "./helper-api"
import { loginId } from "./listing"
import type { HelperCapabilities } from "./protocol"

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

describe("AppleProvider.save", () => {
  const url = new URL("https://example.com/")

  /** A helper whose listing turns from `before` into `after` once asked to save. */
  function saving(before: string[], after: string[]) {
    const listed = (usernames: string[]) =>
      listing(
        ...usernames.map((name): [string, string] => [name, "example.com"]),
      )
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
    const { apple, listLogins, saveLogin } = saving([], ["me"])
    const page = new URL("http://192.168.1.1:8080/login")
    expect(await saveOutcome(apple, "me", page)).toBe("stored")
    expect(saveLogin).toHaveBeenCalledWith("192.168.1.1", "me", "pw")
    expect(listLogins).toHaveBeenCalledWith("192.168.1.1")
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
  ): Promise<string> {
    vi.useFakeTimers()
    try {
      const outcome = apple
        .update("apple", loginId("old", "parent.example.com"), {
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
    expect(listLogins).toHaveBeenCalledWith("parent.example.com")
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

describe("AppleProvider.oneTimeCode", () => {
  it("gives a code that expires at the end of its 30-second step", async () => {
    const { apple, codeEntries } = providerListing(() => listing())
    codeEntries.mockResolvedValue([{ username: "me", domain: "example.com" }])
    vi.spyOn(apple.api, "readCode").mockResolvedValue("123456")
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 2, 7, 26, 35) })
    try {
      expect(
        await apple.oneTimeCode("apple", loginId("me", "example.com"), null),
      ).toEqual({
        code: "123456",
        period: 30,
        expiresAt: Date.UTC(2026, 11, 2, 7, 27, 0),
      })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("AppleProvider.credential", () => {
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
