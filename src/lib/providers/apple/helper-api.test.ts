import { afterEach, describe, expect, it, vi } from "vitest"
import { HelperApi, type HelperApiSession } from "./helper-api"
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
    capabilities: {},
    paired: true,
  } satisfies HelperApiSession
  return { api: new HelperApi(session), session }
}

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
    session.capabilities = { canFillOneTimeCodes: true }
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

  /** The API after it listed the host's logins and the page's codes once each. */
  async function apiThatListed() {
    vi.useFakeTimers()
    const { session } = apiAnswering({ STATUS: 3 })
    session.capabilities = { canFillOneTimeCodes: true }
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
    await expect(api.readPassword("example.com", "")).rejects.toMatchObject({
      code: "apple.passwordMismatch",
    })
  })

  it("gives none for a login that has only a passkey", async () => {
    const { api } = apiAnswering({
      STATUS: 0,
      Entries: [{ USR: "me", PWD: "", sites: ["example.com"] }],
    })
    expect(await api.readPassword("example.com", "me")).toBeNull()
  })
})

describe("HelperApi saving", () => {
  const sentFields = (session: { query: { mock: { calls: unknown[][] } } }) =>
    session.query.mock.calls.map((call) => call[1])

  it("names no saved login when it saves for a host", async () => {
    const { api, session } = apiAnswering({ STATUS: 0 })
    await api.saveLogin("example.com", "me", "pw")
    await api.saveLoginAskingForUsername("example.com", "pw")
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
