import { afterEach, describe, expect, it, vi } from "vitest"
import { HelperApi, type HelperApiSession } from "./helper-api"
import { HelperCapabilities } from "./helper-capabilities"
import type { AppleState } from "./helper-session"

/** The API over a session whose helper answers each query with `reply`. */
function apiAnswering(reply: Record<string, unknown>) {
  const session = {
    ask: vi.fn(async () => ({ cmd: 0, ...reply })),
    query: vi.fn(async () => reply),
    post: vi.fn(),
    ensureConnected: vi.fn(async () => {}),
    onChange: vi.fn((_listener: (state: AppleState) => void) => {}),
    onCodesChanged: vi.fn((_listener: () => void) => {}),
    capabilities: new HelperCapabilities(),
    paired: true,
  } satisfies HelperApiSession
  return { api: new HelperApi(session), session }
}

it("launches Passwords with or without a top-level search URL", async () => {
  const { api, session } = apiAnswering({})
  await api.openApp()
  await api.openAppSearching("example.test")
  expect(session.post.mock.calls).toEqual([
    [{ cmd: 13 }],
    [{ cmd: 13, searchQueryURL: "https://example.test" }],
  ])
  expect(session.ensureConnected).toHaveBeenCalledTimes(2)
  expect(session.ask).not.toHaveBeenCalled()
  expect(session.query).not.toHaveBeenCalled()
})

describe("HelperApi Passwords app actions", () => {
  const host = "example.test"
  const uri = "otpauth://totp/test"

  it("opens the new password form and code setup with supported fields", async () => {
    const { api, session } = apiAnswering({})
    session.capabilities = new HelperCapabilities({
      canOpenPasswordsAppToNewPasswordSheet: true,
      scanForOTPURI: true,
    })
    await api.openNewPasswordForm(host)
    await api.openCodeSetup(host, uri)
    expect(session.ensureConnected).toHaveBeenCalledOnce()
    expect(session.post.mock.calls).toStrictEqual([
      [{ cmd: 13, newPasswordWithSuggestedURL: "https://example.test" }],
      [{ cmd: 13, setUpTOTPPageURL: host, setUpTOTPURI: uri }],
    ])
  })

  it("checks the host before searching and after checking new form support", async () => {
    const { api, session } = apiAnswering({})
    await expect(api.openAppSearching("")).rejects.toMatchObject({
      code: "invalidSite",
    })
    expect(session.ensureConnected).not.toHaveBeenCalled()
    await expect(api.openNewPasswordForm("")).rejects.toMatchObject({
      code: "apple.unsupported",
    })
    session.capabilities = new HelperCapabilities({
      canOpenPasswordsAppToNewPasswordSheet: true,
    })
    await expect(api.openNewPasswordForm("")).rejects.toMatchObject({
      code: "invalidSite",
    })
    expect(session.ensureConnected).toHaveBeenCalledTimes(2)
    expect(session.post).not.toHaveBeenCalled()
  })

  it("requires both pairing and code setup support", async () => {
    const { api, session } = apiAnswering({})
    await expect(api.openCodeSetup(host, uri)).rejects.toMatchObject({
      code: "locked",
    })
    const unpaired = new HelperApi({
      ...session,
      paired: false,
      capabilities: new HelperCapabilities({ scanForOTPURI: true }),
    })
    await expect(unpaired.openCodeSetup(host, uri)).rejects.toMatchObject({
      code: "locked",
    })
    expect(session.ensureConnected).not.toHaveBeenCalled()
    expect(session.post).not.toHaveBeenCalled()
  })
})

describe("HelperApi.listLogins", () => {
  it("tells a site set never to save apart from its logins", async () => {
    const { api } = apiAnswering({
      STATUS: 0,
      Entries: [
        { USR: "someone", PWD: "Not Included", sites: ["example.com"] },
        { USR: "Passwords not saved", sites: ["example.com"] },
      ],
    })
    const listing = await api.listLogins("example.com")
    expect(listing.neverSaved).toBe(true)
    expect(listing.logins.map((login) => login.username)).toEqual(["someone"])
  })

  it("takes a site with only logins as one that saves", async () => {
    const { api } = apiAnswering({
      STATUS: 0,
      Entries: [{ USR: "someone", sites: ["example.com"] }],
    })
    expect((await api.listLogins("example.com")).neverSaved).toBe(false)
  })

  it("does not ask the helper about an address without a host name", async () => {
    const { api, session } = apiAnswering({ STATUS: 0 })
    expect(await api.listLogins("")).toEqual({ logins: [], neverSaved: false })
    expect(session.query).not.toHaveBeenCalled()
  })
})

describe("HelperApi listings asked for at the same time", () => {
  const page = new URL("https://example.com/verify")

  /** The API over a helper that answers when the test says so. */
  function apiAnsweringLater() {
    const { session } = apiAnswering({})
    const answers: ((reply: Record<string, unknown>) => void)[] = []
    session.capabilities = new HelperCapabilities({ canFillOneTimeCodes: true })
    session.query.mockImplementation(
      () => new Promise((resolve) => answers.push(resolve)),
    )
    return { api: new HelperApi(session), session, answers }
  }

  it("asks the helper once for the codes that a field, its menu and the toolbar want", async () => {
    const { api, session, answers } = apiAnsweringLater()
    const wanted = [1, 2, 3].map(() => api.listCodes(page, []))
    await vi.waitFor(() => expect(answers).toHaveLength(1))
    answers[0]?.({
      STATUS: 0,
      Entries: [{ username: "me", domain: "example.com", source: "totp" }],
    })
    const listings = await Promise.all(wanted)
    expect(listings.map((codes) => codes.length)).toEqual([1, 1, 1])
    expect(session.query).toHaveBeenCalledOnce()

    const later = api.listCodes(page, [])
    await vi.waitFor(() => expect(answers).toHaveLength(2))
    answers[1]?.({ STATUS: 3 })
    await later
  })

  it("serializes listings for different frames and continues after a failure", async () => {
    const { api, session } = apiAnswering({ STATUS: 3 })
    session.capabilities = new HelperCapabilities({ canFillOneTimeCodes: true })
    const pending = Promise.withResolvers<Record<string, unknown>>()
    session.query.mockReturnValueOnce(pending.promise)
    const first = api.listCodes(page, [])
    const next = api.listCodes(page, ["https://parent.example.test/"])
    await vi.waitFor(() => expect(session.query).toHaveBeenCalledOnce())
    pending.reject(new Error("interrupted"))
    await expect(first).rejects.toThrow("interrupted")
    await expect(next).resolves.toEqual([])
    expect(session.query).toHaveBeenCalledTimes(2)
  })

  it("keeps the replacement when an invalidated listing fails late", async () => {
    const { api, session } = apiAnswering({ STATUS: 3 })
    const pending = Promise.withResolvers<Record<string, unknown>>()
    session.query.mockReturnValueOnce(pending.promise)
    const old = api.listLogins(page.hostname)
    session.onCodesChanged.mock.lastCall?.[0]()
    await api.listLogins(page.hostname)
    pending.reject(new Error("interrupted"))
    await expect(old).rejects.toThrow("interrupted")
    await api.listLogins(page.hostname, { recent: true })
    expect(session.query).toHaveBeenCalledTimes(2)
  })

  it("asks for each page and each host of their own", async () => {
    const { api, session, answers } = apiAnsweringLater()
    const wanted = [api.listLogins("example.com"), api.listLogins("a.example")]
    await vi.waitFor(() => expect(answers).toHaveLength(2))
    for (const answer of answers) answer({ STATUS: 3 })
    await Promise.all(wanted)
    expect(session.query).toHaveBeenCalledTimes(2)
  })

  it("does not check a save against a listing sent before it", async () => {
    const { api, answers } = apiAnsweringLater()
    const before = api.listLogins("example.com")
    const save = api.saveLogin("example.com", "me", "pw")
    await vi.waitFor(() => expect(answers).toHaveLength(2))
    answers[1]?.({ STATUS: 0 })
    await save
    const after = api.listLogins("example.com")
    await vi.waitFor(() => expect(answers).toHaveLength(3))
    answers[0]?.({ STATUS: 3 })
    answers[2]?.({
      STATUS: 0,
      Entries: [{ USR: "me", sites: ["example.com"] }],
    })
    expect((await before).logins).toHaveLength(0)
    expect((await after).logins).toHaveLength(1)
  })
})

describe("HelperApi listings of a moment ago", () => {
  afterEach(() => vi.useRealTimers())

  const HOST = "example.com"
  const page = new URL("https://example.com/verify")

  it("isolates parsed login metadata from the reply and other callers", async () => {
    const entry = { USR: "me", sites: [HOST], PWD: "synthetic" }
    const { api, session } = apiAnswering({ STATUS: 0, Entries: [entry] })
    const [first, second] = await Promise.all([
      api.listLogins(HOST),
      api.listLogins(HOST),
    ])
    first.logins[0]?.sites.push("changed.test")
    entry.USR = "changed"
    entry.sites.length = 0
    expect(second.logins[0]?.sites).toEqual([HOST])
    const recent = await api.listLogins(HOST, { recent: true })
    expect(recent).toStrictEqual(second)
    expect(recent.logins[0]).not.toHaveProperty("PWD")
    expect(session.query).toHaveBeenCalledOnce()
  })

  it("keeps only independent copies of code metadata", async () => {
    const entry = { username: "me", source: "totp", code: "000000" }
    const { api, session } = apiAnswering({ STATUS: 0, Entries: [entry] })
    session.capabilities = new HelperCapabilities({ canFillOneTimeCodes: true })
    const first = await api.listCodes(page, [])
    first.splice(0)
    entry.username = "changed"
    expect(await api.listCodes(page, [], { recent: true })).toStrictEqual([
      { username: "me", domain: HOST },
    ])
    expect(session.query).toHaveBeenCalledOnce()
  })

  it("retries after a shared listing fails", async () => {
    const { api, session } = apiAnswering({ STATUS: 3 })
    session.query.mockRejectedValueOnce(new Error("no reply"))
    const results = await Promise.allSettled([
      api.listLogins(HOST),
      api.listLogins(HOST),
    ])
    expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"])
    expect(await api.listLogins(HOST, { recent: true })).toEqual({
      logins: [],
      neverSaved: false,
    })
    expect(session.query).toHaveBeenCalledTimes(2)
  })

  /** The API after it listed the host's logins and the page's codes once each. */
  async function apiThatListed() {
    vi.useFakeTimers()
    const { session } = apiAnswering({ STATUS: 3 })
    session.capabilities = new HelperCapabilities({ canFillOneTimeCodes: true })
    const api = new HelperApi(session)
    await api.listLogins(HOST)
    await api.listCodes(page, [])
    session.query.mockClear()
    /** How many queries checking a chosen login and a chosen code takes now. */
    const queriesToCheck = async () => {
      session.query.mockClear()
      await api.listLogins(HOST, { recent: true })
      await api.listCodes(page, [], { recent: true })
      return session.query.mock.calls.length
    }
    return { api, session, queriesToCheck }
  }

  it("tell for a minute which logins and codes were offered", async () => {
    const { queriesToCheck } = await apiThatListed()
    expect(await queriesToCheck()).toBe(0)
    await vi.advanceTimersByTimeAsync(59_000)
    expect(await queriesToCheck()).toBe(0)
    await vi.advanceTimersByTimeAsync(1000)
    expect(await queriesToCheck()).toBe(2)
  })

  it("do not stand in for a listing the user asks for", async () => {
    const { api, session } = await apiThatListed()
    await api.listLogins(HOST)
    await api.listCodes(page, [])
    expect(session.query).toHaveBeenCalledTimes(2)
  })

  it.each<
    [string, (setup: Awaited<ReturnType<typeof apiThatListed>>) => unknown]
  >([
    ["a save", ({ api }) => api.saveLogin(HOST, "me", "pw")],
    [
      "a save that failed",
      ({ api, session }) => {
        session.query.mockRejectedValueOnce(new Error("no answer"))
        return api.saveLogin(HOST, "me", "pw").catch(() => {})
      },
    ],
    [
      "the end of the session",
      ({ session }) =>
        session.onChange.mock.lastCall?.[0]({ phase: "unpaired" }),
    ],
    [
      "word of other codes",
      ({ session }) => session.onCodesChanged.mock.lastCall?.[0](),
    ],
  ])("are forgotten after %s", async (_event, happen) => {
    const setup = await apiThatListed()
    await happen(setup)
    expect(await setup.queriesToCheck()).toBe(2)
  })
})

describe("HelperApi.keepsLogins", () => {
  it("tells a host Passwords keeps logins for, without pairing", async () => {
    const { api, session } = apiAnswering({
      payload: "RememberLoginAndPassword",
    })
    expect(await api.keepsLogins("github.com")).toBe(true)
    expect(session.ask).toHaveBeenCalledWith(
      expect.objectContaining({ cmd: 3 }),
      expect.anything(),
    )
    expect(session.query).not.toHaveBeenCalled()
  })

  it("takes a host Passwords does not know as one without logins", async () => {
    const { api } = apiAnswering({ payload: "UnknownPage" })
    expect(await api.keepsLogins("example.com")).toBe(false)
  })
})

describe("HelperApi.password", () => {
  it("reports a mismatched password reply separately from a missing login", async () => {
    const { api } = apiAnswering({
      STATUS: 0,
      Entries: [{ USR: "other", PWD: "other", sites: ["example.com"] }],
    })
    await expect(
      api.readPassword({ site: "example.com", username: "" }),
    ).rejects.toMatchObject({
      code: "apple.passwordMismatch",
    })
  })

  it.each(["", null])(
    "returns null when the helper reports PWD %j",
    async (PWD) => {
      const { api } = apiAnswering({
        STATUS: 0,
        Entries: [{ USR: "me", PWD, sites: ["example.com"] }],
      })
      expect(
        await api.readPassword({ site: "example.com", username: "me" }),
      ).toBeNull()
    },
  )
})

describe("HelperApi saving", () => {
  const sentFields = (session: { query: { mock: { calls: unknown[][] } } }) =>
    session.query.mock.calls.map((call) => call[1])

  it("names no saved login when it saves for a host", async () => {
    const { api, session } = apiAnswering({ STATUS: 0 })
    await api.saveLogin("example.com", "me", "pw")
    await api.saveLogin("example.com", "", "pw")
    expect(sentFields(session)).toEqual([
      {
        ACT: 4,
        URL: "",
        USR: "",
        PWD: "",
        NURL: "example.com",
        NUSR: "me",
        NPWD: "pw",
      },
      {
        ACT: 4,
        URL: "",
        USR: "",
        PWD: "",
        NURL: "example.com",
        NUSR: "",
        NPWD: "pw",
      },
    ])
  })

  it("names the login to change by its site and username", async () => {
    const { api, session } = apiAnswering({ STATUS: 0 })
    await api.changeLogin(
      { site: "example.com", username: "old" },
      { username: "new", password: "pw" },
    )
    expect(sentFields(session)).toEqual([
      {
        ACT: 4,
        URL: "example.com",
        USR: "old",
        PWD: "",
        NURL: "example.com",
        NUSR: "new",
        NPWD: "pw",
      },
    ])
  })
})
