import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { updateSettings } from "@/lib/settings"
import { AppleProvider } from "./apple-provider"
import type { SiteListing } from "./helper-api"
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
  const offerLogin = vi
    .spyOn(apple.api, "offerLogin")
    .mockResolvedValue(undefined)
  const codeEntries = vi.spyOn(apple.api, "codeEntries").mockResolvedValue([])
  vi.spyOn(apple.helper, "capabilities", "get").mockReturnValue(capabilities)
  return { apple, listLogins, offerLogin, codeEntries }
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
    fake.offerLogin.mockImplementation(async () => {
      current = listed(after)
    })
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

  it("saves the site with the address's port and checks the listing by host", async () => {
    const { apple, listLogins, offerLogin } = saving([], ["me"])
    const page = new URL("http://192.168.1.1:8080/login")
    expect(await saveOutcome(apple, "me", page)).toBe("stored")
    expect(offerLogin).toHaveBeenCalledWith("192.168.1.1:8080", "me", "pw")
    expect(listLogins).toHaveBeenCalledWith("192.168.1.1")
  })

  it("takes a user name of only spaces as none", async () => {
    const { apple, offerLogin } = saving(["someone"], ["someone"])
    expect(await saveOutcome(apple, "  ")).toBe("apple.saveUnconfirmed")
    expect(offerLogin).toHaveBeenCalledWith("example.com", "", "pw")
  })

  it("refuses a login without a password before asking the helper", async () => {
    const { apple, listLogins, offerLogin } = saving([], ["me"])
    await expect(
      apple.save("apple", { url, username: "me", password: "" }),
    ).rejects.toMatchObject({ code: "apple.emptyPassword" })
    expect(listLogins).not.toHaveBeenCalled()
    expect(offerLogin).not.toHaveBeenCalled()
  })

  it("reports a named login the listing lacks as not stored", async () => {
    const { apple } = saving(["someone"], ["someone"])
    expect(await saveOutcome(apple, "me")).toBe("apple.notSaved")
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
  it("gives a login without a password its user name and an empty password", async () => {
    const { apple } = providerListing(() => listing(["alice", "github.com"]))
    vi.spyOn(apple.api, "password").mockResolvedValue(null)
    const page = new URL("https://github.com/login")
    const [login] = await apple.logins("apple", page)
    if (!login) throw new Error("Expected a test login")

    expect(await apple.credential("apple", login.id, page)).toEqual({
      username: "alice",
      password: "",
    })
  })
  it("reads the password of a login saved for a site with a port", async () => {
    const { apple } = providerListing(() =>
      listing(["admin", "192.168.1.1:8080"]),
    )
    const password = vi.spyOn(apple.api, "password").mockResolvedValue("pw")
    const page = new URL("http://192.168.1.1:8080/")
    const [login] = await apple.logins("apple", page)
    if (!login) throw new Error("Expected a test login")

    expect(await apple.credential("apple", login.id, page)).toEqual({
      username: "admin",
      password: "pw",
    })
    expect(password).toHaveBeenCalledWith("192.168.1.1:8080", "admin")
  })
})
