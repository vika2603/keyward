import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { AppleProvider } from "@/lib/providers/apple/apple-provider"
import { Cmd } from "@/lib/providers/apple/protocol"
import { setFieldFixes } from "@/lib/saved-fields"
import { updateSettings } from "@/lib/settings"
import {
  contentConfig,
  fillCode,
  fillLogin,
  fillNewPassword,
  fillOneField,
  freshCode,
  hasCodes,
} from "./autofill"
import { fillFirst } from "./fill-shortcut"
import { isFilledPassword } from "./filled-logins"
import { listHistory } from "./history"
import { Providers } from "./providers"
import { recentFills } from "./recent-fills"
import { markRecent, recallSignIn, rememberUsername } from "./recent-usernames"
import { onSubmitted } from "./save-prompt"
import { pauseSite } from "./site-pause"
import {
  accountVault,
  appleVault,
  fakeProviders,
  pageModule,
  resetBackground,
  setFrame,
  siteEntry,
} from "./test-support"

vi.mock("./page", async () => (await import("./test-support")).pageModule)

const TAB = 9
/** The tab and the document of its top frame, as `beforeEach` sets it. */
const TOP_DOCUMENT = [
  TAB,
  `${TAB}:0 https://accounts.example.com/login`,
] as const
const credential = { username: "someone", password: "stored-password" }

beforeEach(() => {
  resetBackground()
  setFrame(TAB, 0, "https://accounts.example.com/login")
})

describe("freshCode", () => {
  it("waits for rollover, reading once more only when expiry is known", async () => {
    vi.useFakeTimers()
    try {
      const now = Date.now()
      const read = vi
        .fn()
        .mockResolvedValueOnce({ code: "old", expiresAt: now + 1200 })
        .mockResolvedValueOnce({ code: "new", expiresAt: now + 31200 })
      const pending = freshCode(read)
      await vi.advanceTimersByTimeAsync(1100)
      expect(read).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(200)
      expect((await pending).code).toBe("new")
      expect(read).toHaveBeenCalledTimes(2)
      const native = vi.fn(async () => ({ code: "native" }))
      await freshCode(native)
      expect(native).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
  it("does not send a stale replacement", async () => {
    await expect(
      freshCode(async () => ({ code: "expired", expiresAt: Date.now() - 1 })),
    ).rejects.toMatchObject({ code: "invalidInput" })
  })
})
describe("fillOneField", () => {
  it("requests only the code and leaves the account history alone", async () => {
    const code = { code: "123456", period: 30, expiresAt: Date.now() + 60_000 }
    const { providers, calls } = fakeProviders([{ info: accountVault, code }])
    await recentFills("enable")
    pageModule.sendToDocument
      .mockResolvedValueOnce({ kind: "code", token: "otp" })
      .mockResolvedValueOnce(true)
    await fillOneField(providers, TAB, 0, accountVault.id, "id")
    expect(calls.credential).not.toHaveBeenCalled()
    expect(pageModule.sendToDocument).toHaveBeenLastCalledWith(
      ...TOP_DOCUMENT,
      {
        type: "fillField",
        kind: "code",
        token: "otp",
        origin: "https://accounts.example.com",
        value: code.code,
      },
    )
    expect((await recentFills("list")).entries).toEqual([])
  })
  it("stops if the site was paused while the vault was confirming", async () => {
    const { providers, calls } = fakeProviders([
      { info: accountVault, credential },
    ])
    pageModule.sendToDocument.mockResolvedValueOnce({
      kind: "password",
      token: "target",
    })
    calls.credential.mockImplementationOnce(() =>
      pauseSite(TAB, "accounts.example.com", "tab"),
    )
    await fillOneField(providers, TAB, 0, accountVault.id, "id")
    expect(pageModule.sendToDocument).toHaveBeenCalledTimes(1)
    expect((await contentConfig(providers, TAB, 0)).active).toBe(false)
    await pauseSite(TAB, "accounts.example.com", "resume")
    expect((await contentConfig(providers, TAB, 0)).active).toBe(true)
  })

  it("sends just the chosen username and never reads a password", async () => {
    const { providers, calls } = fakeProviders([
      {
        info: accountVault,
        credential,
        logins: [{ id: "id", title: "Example", username: "someone" }],
      },
    ])
    pageModule.sendToDocument
      .mockResolvedValueOnce({ kind: "username", token: "target" })
      .mockResolvedValueOnce(true)
    await fillOneField(providers, TAB, 0, accountVault.id, "id")
    expect(calls.credential).not.toHaveBeenCalled()
    expect(pageModule.sendToDocument).toHaveBeenLastCalledWith(
      ...TOP_DOCUMENT,
      {
        type: "fillField",
        origin: "https://accounts.example.com",
        kind: "username",
        token: "target",
        value: "someone",
      },
    )
  })
  it("does not read a secret when the target is gone", async () => {
    const { providers, calls } = fakeProviders([
      { info: accountVault, credential },
    ])
    pageModule.sendToDocument.mockResolvedValueOnce(false)
    await fillOneField(providers, TAB, 0, accountVault.id, "id")
    expect(calls.credential).not.toHaveBeenCalled()
    expect(pageModule.sendToDocument).toHaveBeenCalledTimes(1)
  })
  it("checks HTTPS restrictions before sending the password", async () => {
    setFrame(TAB, 0, "http://accounts.example.com/login")
    const { providers } = fakeProviders([
      { info: accountVault, credential: { ...credential, hasHttpsUri: true } },
    ])
    pageModule.sendToDocument.mockResolvedValueOnce({
      kind: "password",
      token: "target",
    })
    await expect(
      fillOneField(providers, TAB, 0, accountVault.id, "id"),
    ).rejects.toMatchObject({ code: "insecureHttp" })
    expect(pageModule.sendToDocument).toHaveBeenCalledTimes(1)
  })
})

describe("fillLogin", () => {
  it("waits for the appended code even with global submit on, respecting an explicit site choice", async () => {
    const { providers } = fakeProviders([{ info: accountVault, credential }])
    await updateSettings({ autoSubmit: true })
    setFrame(TAB, 0, "https://auth.redhat.com/login")
    await fillLogin(providers, TAB, 0, accountVault.id, "item-1")
    expect(pageModule.sendToDocument).toHaveBeenLastCalledWith(
      TAB,
      expect.any(String),
      expect.objectContaining({ autoSubmit: false }),
    )
    await updateSettings({
      sites: [siteEntry({ autoSubmit: true }, { site: "auth.redhat.com" })],
    })
    await fillLogin(providers, TAB, 0, accountVault.id, "item-1")
    expect(pageModule.sendToDocument).toHaveBeenLastCalledWith(
      TAB,
      expect.any(String),
      expect.objectContaining({ autoSubmit: true }),
    )
  })
  it("remembers who signed in, so a code step that follows offers that login first", async () => {
    const { providers } = fakeProviders([{ info: accountVault, credential }])
    await fillLogin(providers, TAB, 0, accountVault.id, "item-1")
    expect(await recallSignIn(TAB, "example.com")).toMatchObject({
      username: "someone",
    })
  })

  it("replaces a previous username with the chosen password-only entry", async () => {
    const { providers } = fakeProviders([
      {
        info: appleVault,
        username: "",
        credential: { ...credential, username: "" },
      },
    ])
    await rememberUsername(TAB, "example.com", "earlier")
    await fillLogin(providers, TAB, 0, appleVault.id, "no-name")
    expect(await recallSignIn(TAB, "example.com")).toEqual({
      username: "",
      login: { vaultId: appleVault.id, loginId: "no-name" },
    })
  })

  it("keeps what it filled, so a login submitted with another password is told apart", async () => {
    const { providers } = fakeProviders([{ info: accountVault, credential }])
    await fillLogin(providers, TAB, 0, accountVault.id, "item-1")
    const filled = (password: string) =>
      isFilledPassword(TAB, "example.com", accountVault.id, "item-1", password)
    expect(await filled(credential.password)).toBe(true)
    expect(await filled("typed by hand")).toBe(false)
  })

  it("sends the login to the frame together with the origin it was checked for", async () => {
    const { providers, calls } = fakeProviders([
      { info: accountVault, credential },
    ])
    await fillLogin(providers, TAB, 0, accountVault.id, "item-1")
    expect(calls.credential).toHaveBeenCalledWith(
      accountVault.id,
      "item-1",
      new URL("https://accounts.example.com/login"),
    )
    expect(pageModule.sendToDocument).toHaveBeenCalledWith(...TOP_DOCUMENT, {
      type: "fill",
      origin: "https://accounts.example.com",
      ...credential,
      fields: [],
      autoSubmit: false,
    })
  })

  it("submits after filling where the site's rule says so, whatever the settings say", async () => {
    await updateSettings({ sites: [siteEntry({ autoSubmit: true })] })
    const { providers } = fakeProviders([{ info: accountVault, credential }])
    await fillLogin(providers, TAB, 0, accountVault.id, "item-1")
    expect(pageModule.sendToDocument).toHaveBeenCalledWith(
      ...TOP_DOCUMENT,
      expect.objectContaining({ type: "fill", autoSubmit: true }),
    )
  })

  it("delivers nothing when the frame navigated while the password was read", async () => {
    const { providers, calls } = fakeProviders([
      { info: accountVault, credential },
    ])
    calls.credential.mockImplementation(() =>
      setFrame(TAB, 0, "https://attacker.net/"),
    )
    await expect(
      fillLogin(providers, TAB, 0, accountVault.id, "item-1"),
    ).rejects.toMatchObject({
      code: "pageChanged",
    })
    expect(pageModule.sendToFrame).not.toHaveBeenCalled()
  })

  it("delivers nothing to a reloaded page of the same site", async () => {
    const { providers, calls } = fakeProviders([
      { info: accountVault, credential },
    ])
    calls.credential.mockImplementation(() =>
      setFrame(TAB, 0, "https://accounts.example.com/login?again"),
    )
    await expect(
      fillLogin(providers, TAB, 0, accountVault.id, "item-1"),
    ).rejects.toMatchObject({
      code: "pageChanged",
    })
  })

  it("passes on a failed send to a frame that still shows the document", async () => {
    const { providers } = fakeProviders([{ info: accountVault, credential }])
    pageModule.sendToDocument.mockRejectedValueOnce(new Error("no listener"))
    await expect(
      fillLogin(providers, TAB, 0, accountVault.id, "item-1"),
    ).rejects.toThrow("no listener")
  })

  describe("from a vault that asks the user before it gives a password", () => {
    const asking = { info: appleVault, credential, username: "someone" }
    const usernameFill = expect.objectContaining({
      type: "fill",
      username: "someone",
      password: "",
      autoSubmit: false,
    })
    /** The messages sent to the top frame's document, in order. */
    const sent = () =>
      pageModule.sendToDocument.mock.calls.map(([, , message]) => message)

    it("reads no password for a form without a password field", async () => {
      const { providers, calls } = fakeProviders([asking])
      pageModule.sendToDocument.mockResolvedValueOnce(false)
      await fillLogin(providers, TAB, 0, appleVault.id, "item-1")
      expect(calls.username).toHaveBeenCalledWith(
        appleVault.id,
        "item-1",
        new URL("https://accounts.example.com/login"),
      )
      expect(calls.credential).not.toHaveBeenCalled()
      expect(sent()).toEqual([{ type: "fillsPassword" }, usernameFill])
      expect(pageModule.sendToDocument).toHaveBeenLastCalledWith(
        ...TOP_DOCUMENT,
        usernameFill,
      )
      // The password step that follows offers this login first.
      expect(await recallSignIn(TAB, "example.com")).toMatchObject({
        username: "someone",
      })
    })

    it("keeps the chosen Passwords entry through a formatted username step without reading a password", async () => {
      const username = "+12025550123"
      const { providers, calls } = fakeProviders([{ ...asking, username }])
      pageModule.sendToDocument.mockResolvedValueOnce(false)
      await fillLogin(providers, TAB, 0, appleVault.id, "phone-entry")
      await onSubmitted(providers, TAB, 0, {
        username: "+1 202 555 0123",
        password: "",
      })
      expect(await recallSignIn(TAB, "example.com")).toEqual({
        username,
        login: { vaultId: appleVault.id, loginId: "phone-entry" },
      })
      expect(calls.credential).not.toHaveBeenCalled()
    })

    it.each([
      ["has a password field", true],
      ["does not say, as an earlier version's content script", null],
    ])(
      "fills the user name first, then the password it reads, for a form that %s",
      async (_form, answer) => {
        await updateSettings({ sites: [siteEntry({ autoSubmit: true })] })
        const { providers, calls } = fakeProviders([asking])
        pageModule.sendToDocument.mockResolvedValueOnce(answer)
        await fillLogin(providers, TAB, 0, appleVault.id, "item-1")
        expect(calls.credential).toHaveBeenCalledOnce()
        expect(sent()).toEqual([
          { type: "fillsPassword" },
          usernameFill,
          expect.objectContaining({
            type: "fill",
            ...credential,
            autoSubmit: true,
          }),
        ])
      },
    )

    it("reads the password when the frame cannot be asked", async () => {
      const { providers, calls } = fakeProviders([asking])
      pageModule.sendToDocument.mockRejectedValueOnce(new Error("no listener"))
      await fillLogin(providers, TAB, 0, appleVault.id, "item-1")
      expect(calls.credential).toHaveBeenCalledOnce()
      expect(pageModule.sendToDocument).toHaveBeenLastCalledWith(
        ...TOP_DOCUMENT,
        expect.objectContaining({ type: "fill", ...credential }),
      )
    })

    it("has filled the user name and remembered the sign-in while the user is asked", async () => {
      const { providers, calls } = fakeProviders([asking])
      // A prompt the user dismisses is never answered.
      calls.credential.mockReturnValue(new Promise(() => {}))
      void fillLogin(providers, TAB, 0, appleVault.id, "item-1")
      await vi.waitFor(() => expect(calls.credential).toHaveBeenCalled())
      expect(sent()).toEqual([{ type: "fillsPassword" }, usernameFill])
      expect(await recallSignIn(TAB, "example.com")).toMatchObject({
        username: "someone",
      })
    })

    it("asks for nothing when the login does not match the page", async () => {
      const { providers, calls } = fakeProviders([asking])
      calls.username.mockImplementation(() => {
        throw new Error("The login does not match this page")
      })
      await expect(
        fillLogin(providers, TAB, 0, appleVault.id, "item-1"),
      ).rejects.toThrow("does not match")
      expect(calls.credential).not.toHaveBeenCalled()
      expect(pageModule.sendToDocument).not.toHaveBeenCalled()
    })
  })

  it("does not ask the frame for a vault that gives its password without asking the user", async () => {
    const { providers } = fakeProviders([{ info: accountVault, credential }])
    await fillLogin(providers, TAB, 0, accountVault.id, "item-1")
    expect(pageModule.sendToDocument).toHaveBeenCalledOnce()
    expect(pageModule.sendToDocument).not.toHaveBeenCalledWith(
      ...TOP_DOCUMENT,
      { type: "fillsPassword" },
    )
  })

  it("refuses a vault that does not serve the site", async () => {
    const { providers } = fakeProviders([{ info: accountVault, credential }])
    await expect(
      fillLogin(providers, TAB, 0, appleVault.id, "x"),
    ).rejects.toMatchObject({
      code: "unknownVault",
    })
    expect(pageModule.sendToFrame).not.toHaveBeenCalled()
  })

  it("refuses filling an HTTPS-saved login onto an HTTP page until confirmed", async () => {
    setFrame(TAB, 0, "http://accounts.example.com/login")
    const httpsCredential = { ...credential, hasHttpsUri: true }
    const { providers } = fakeProviders([
      { info: accountVault, credential: httpsCredential },
    ])
    await expect(
      fillLogin(providers, TAB, 0, accountVault.id, "item-1"),
    ).rejects.toMatchObject({
      code: "insecureHttp",
    })
    expect(pageModule.sendToDocument).not.toHaveBeenCalled()

    await fillLogin(providers, TAB, 0, accountVault.id, "item-1", {
      allowInsecureHttp: true,
    })
    expect(pageModule.sendToDocument).toHaveBeenCalledOnce()
  })

  it("fills a frame from another site until the setting turns that off", async () => {
    setFrame(TAB, 4, "https://widget.other.net/login")
    const { providers } = fakeProviders([{ info: accountVault, credential }])
    await fillLogin(providers, TAB, 4, accountVault.id, "item-1")
    expect(pageModule.sendToDocument).toHaveBeenCalledWith(
      TAB,
      expect.stringContaining("https://widget.other.net"),
      expect.objectContaining({
        origin: "https://widget.other.net",
      }),
    )
    await updateSettings({ crossSiteFrames: false })
    await expect(
      fillLogin(providers, TAB, 4, accountVault.id, "item-1"),
    ).rejects.toMatchObject({
      code: "fillDisabled",
    })
  })

  it("lets the rules of the page, not of the frame, decide on frames from other sites", async () => {
    setFrame(TAB, 4, "https://widget.other.net/login")
    const { providers } = fakeProviders([{ info: accountVault, credential }])
    await updateSettings({
      sites: [
        siteEntry({ crossSiteFrames: false }),
        siteEntry({ crossSiteFrames: true }, { site: "other.net" }),
      ],
    })
    await expect(
      fillLogin(providers, TAB, 4, accountVault.id, "item-1"),
    ).rejects.toMatchObject({ code: "fillDisabled" })
    await updateSettings({
      crossSiteFrames: false,
      sites: [siteEntry({ crossSiteFrames: true })],
    })
    await fillLogin(providers, TAB, 4, accountVault.id, "item-1")
    expect(pageModule.sendToDocument).toHaveBeenCalledWith(
      TAB,
      expect.stringContaining("https://widget.other.net"),
      expect.objectContaining({ origin: "https://widget.other.net" }),
    )
  })

  it("fills no frame of any site on a page where Keyward is off", async () => {
    setFrame(TAB, 4, "https://widget.other.net/login")
    const { providers } = fakeProviders([{ info: accountVault, credential }])
    await updateSettings({ sites: [siteEntry({ enabled: false })] })
    await expect(
      fillLogin(providers, TAB, 4, accountVault.id, "item-1"),
    ).rejects.toMatchObject({ code: "fillDisabled" })
    expect(pageModule.sendToDocument).not.toHaveBeenCalled()
  })

  it("fills a frame of the page's own site with that setting off", async () => {
    await updateSettings({ crossSiteFrames: false })
    setFrame(TAB, 5, "https://idmsa.example.com/signin")
    const { providers } = fakeProviders([{ info: accountVault, credential }])
    await fillLogin(providers, TAB, 5, accountVault.id, "item-1")
    expect(pageModule.sendToDocument).toHaveBeenCalledWith(
      TAB,
      expect.stringContaining("https://idmsa.example.com"),
      expect.objectContaining({
        origin: "https://idmsa.example.com",
      }),
    )
  })

  it("does not fill on a site whose rule disables it", async () => {
    await updateSettings({
      sites: [siteEntry({ enabled: false })],
    })
    const { providers } = fakeProviders([{ info: accountVault, credential }])
    await expect(
      fillLogin(providers, TAB, 0, accountVault.id, "item-1"),
    ).rejects.toMatchObject({
      code: "fillDisabled",
    })
  })
})

describe("fillNewPassword", () => {
  const generated = "generated-test-value"

  it("sends the password with the frame's origin and keeps it in the generator's history", async () => {
    await fillNewPassword(TAB, 0, generated)
    expect(pageModule.sendToDocument).toHaveBeenCalledWith(...TOP_DOCUMENT, {
      type: "fillNew",
      origin: "https://accounts.example.com",
      password: generated,
    })
    expect(await listHistory()).toMatchObject([
      { value: generated, kind: "password", host: "accounts.example.com" },
    ])
  })

  it("sends nothing to a frame from another site while the setting is off", async () => {
    await updateSettings({ crossSiteFrames: false })
    setFrame(TAB, 4, "https://widget.other.net/signup")
    await expect(fillNewPassword(TAB, 4, generated)).rejects.toMatchObject({
      code: "fillDisabled",
    })
    expect(pageModule.sendToDocument).not.toHaveBeenCalled()
    expect(await listHistory()).toEqual([])
  })
})

describe("fillFirst", () => {
  const login = { id: "item-1", username: "someone", title: "Example" }
  const second = { id: "item-2", username: "another", title: "Example" }

  beforeEach(() => {
    pageModule.activeTab.mockResolvedValue({ id: TAB })
    const topFrame = {
      frameId: 0,
    } as Browser.webNavigation.GetAllFrameResultDetails
    vi.spyOn(fakeBrowser.webNavigation, "getAllFrames").mockImplementation(
      // The typings resolve to the callback overload, which returns nothing.
      (async () => [topFrame]) as never,
    )
    pageModule.sendToFrame.mockImplementation(async (_tab, _frame, message) =>
      (message as { type: string }).type === "fieldInfo"
        ? { hasField: true, focused: true }
        : undefined,
    )
  })

  it("prefers the new service port over a recent fill while keeping the shortcut cycle", async () => {
    const apple = new AppleProvider()
    vi.spyOn(apple, "vaults").mockResolvedValue([appleVault])
    vi.spyOn(apple.helper, "query").mockImplementation(async ({ cmd }) => ({
      STATUS: 0,
      Entries: [8443, 9443].map((port) => ({
        USR: "demo",
        customTitle: `Service ${port}`,
        sites: [`nas.example.org:${port}`],
        ...(cmd === Cmd.GetPasswordForLoginName && { PWD: `fixture-${port}` }),
      })),
    }))
    const providers = new Providers([apple])
    pageModule.sendToFrame.mockResolvedValue({
      hasField: true,
      focused: true,
      fillsPassword: true,
    })
    for (const [pagePort, expected] of [
      [8443, 8443],
      [9443, 9443],
      [9443, 8443],
    ]) {
      setFrame(TAB, 0, `https://nas.example.org:${pagePort}/`)
      pageModule.sendToDocument.mockClear()
      expect(await fillFirst(providers)).toBe("filled")
      expect(pageModule.sendToDocument).toHaveBeenCalledWith(
        TAB,
        expect.any(String),
        expect.objectContaining({
          type: "fill",
          password: `fixture-${expected}`,
          autoSubmit: false,
        }),
      )
    }
  })

  it("keeps multiple choices on the page and announces just the position", async () => {
    await updateSettings({ sites: [siteEntry({ autoSubmit: true })] })
    const { providers } = fakeProviders([
      {
        info: accountVault,
        credential,
        logins: [login, { ...login, id: "other" }],
      },
    ])
    for (const index of [1, 2, 1]) {
      await fillFirst(providers)
      expect(pageModule.sendToDocument).toHaveBeenLastCalledWith(
        ...TOP_DOCUMENT,
        {
          type: "cycleHint",
          origin: "https://accounts.example.com",
          index,
          total: 2,
        },
      )
    }
    const fills = pageModule.sendToDocument.mock.calls
      .map((call) => call[2])
      .filter((msg) => (msg as { type: string }).type === "fill")
    expect(fills).toHaveLength(3)
    for (const fill of fills) expect(fill).toMatchObject({ autoSubmit: false })
  })

  it("fills the first login a ready vault lists for the page", async () => {
    const { providers } = fakeProviders([
      { info: accountVault, credential, logins: [login] },
    ])
    await expect(fillFirst(providers)).resolves.toBe("filled")
    expect(pageModule.sendToDocument).toHaveBeenCalledWith(
      ...TOP_DOCUMENT,
      expect.objectContaining({ type: "fill", username: "someone" }),
    )
  })

  it("fills the account typed on the first step of a two-step login", async () => {
    const { providers, calls } = fakeProviders([
      { info: accountVault, credential, logins: [login, second] },
    ])
    await rememberUsername(TAB, "example.com", "another")
    await fillFirst(providers)
    expect(calls.credential).toHaveBeenCalledWith(
      accountVault.id,
      "item-2",
      expect.any(URL),
    )
  })

  it.each([
    { reason: "used on the step before", login: { ...second } },
    { reason: "pinned on the site", login: { ...second, pinned: true } },
  ])("goes to a login $reason even in a later vault", async (chosen) => {
    const { providers, calls } = fakeProviders([
      { info: appleVault, credential, logins: [login] },
      { info: accountVault, credential, logins: [login, chosen.login] },
    ])
    if (!("pinned" in chosen.login))
      await rememberUsername(TAB, "example.com", "another")
    await fillFirst(providers)
    expect(calls.credential).toHaveBeenCalledWith(
      accountVault.id,
      "item-2",
      expect.any(URL),
    )
  })

  it("continues the chosen account on a password step at the same URL, then cycles", async () => {
    const { providers, calls } = fakeProviders([
      { info: accountVault, credential, logins: [login, second] },
    ])
    const step = (fillsPassword: boolean) =>
      pageModule.sendToFrame.mockResolvedValue({
        hasField: true,
        focused: true,
        fillsPassword,
      })
    step(false)
    await fillFirst(providers)
    step(true)
    await fillFirst(providers)
    await fillFirst(providers)
    expect(calls.credential.mock.calls.map((call) => call[1])).toEqual([
      "item-1",
      "item-1",
      "item-2",
    ])
  })

  it("does not skip the chosen account when retrying a failed shortcut fill", async () => {
    const { providers, calls } = fakeProviders([
      {
        info: appleVault,
        username: "someone",
        credential,
        logins: [login, second],
      },
    ])
    calls.credential.mockRejectedValueOnce(new Error("Canceled"))
    await expect(fillFirst(providers)).rejects.toThrow("Canceled")
    await fillFirst(providers)
    expect(calls.credential.mock.calls.map((call) => call[1])).toEqual([
      "item-1",
      "item-1",
    ])
  })

  it("fills the next login on each further press, and starts over after a while", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      const third = { id: "item-3", username: "third", title: "Example" }
      const { providers, calls } = fakeProviders([
        { info: accountVault, credential, logins: [login, second, third] },
      ])
      const filled: string[] = []
      calls.credential.mockImplementation(async (_vault, loginId) => {
        filled.push(loginId)
        return credential
      })
      for (let press = 0; press < 4; press++) {
        await fillFirst(providers)
        vi.advanceTimersByTime(2_000)
      }
      vi.advanceTimersByTime(60_000)
      await fillFirst(providers)
      expect(filled).toEqual(["item-1", "item-2", "item-3", "item-1", "item-1"])
    } finally {
      vi.useRealTimers()
    }
  })

  it("fills a different login for each of two presses at once", async () => {
    const { providers, calls } = fakeProviders([
      { info: accountVault, credential, logins: [login, second] },
    ])
    await Promise.all([fillFirst(providers), fillFirst(providers)])
    expect(calls.credential.mock.calls.map((call) => call[1])).toEqual([
      "item-1",
      "item-2",
    ])
  })

  it("starts over on another page of the tab", async () => {
    const { providers, calls } = fakeProviders([
      { info: accountVault, credential, logins: [login, second] },
    ])
    await fillFirst(providers)
    setFrame(TAB, 0, "https://accounts.example.com/other")
    await fillFirst(providers)
    expect(calls.credential.mock.calls.map((call) => call[1])).toEqual([
      "item-1",
      "item-1",
    ])
  })

  it("keeps the first order when a login disappears and a new one is added", async () => {
    const third = { ...login, id: "third" }
    const added = { ...login, id: "new" }
    const logins = [login, second, third]
    const { providers, calls } = fakeProviders([
      { info: accountVault, credential, logins },
    ])
    await fillFirst(providers)
    logins.splice(0, logins.length, added, third, login)
    await fillFirst(providers)
    await fillFirst(providers)
    expect(calls.credential.mock.calls.map((call) => call[1])).toEqual([
      login.id,
      third.id,
      added.id,
    ])
  })

  it("reports a login field with nothing to fill when the vaults are locked", async () => {
    const { providers } = fakeProviders([
      {
        info: { ...accountVault, status: "locked" },
        credential,
        logins: [login],
      },
    ])
    await expect(fillFirst(providers)).resolves.toBe("noLogin")
    expect(pageModule.sendToDocument).not.toHaveBeenCalled()
  })

  it("does nothing on a page without a login field", async () => {
    pageModule.sendToFrame.mockResolvedValue({
      hasField: false,
      focused: false,
    })
    const { providers } = fakeProviders([
      { info: accountVault, credential, logins: [login] },
    ])
    await expect(fillFirst(providers)).resolves.toBe("noField")
  })
})

describe("fillCode", () => {
  const code = { code: "123456", period: 30, expiresAt: Date.now() + 60_000 }
  const codeLogin = { id: "item-1", username: "someone", title: "Example" }

  it("sends the current code to the frame with the origin it was checked for", async () => {
    const { providers, calls } = fakeProviders([{ info: accountVault, code }])
    await fillCode(providers, TAB, 0, accountVault.id, "item-1")
    expect(calls.oneTimeCode).toHaveBeenCalledWith(
      accountVault.id,
      "item-1",
      new URL("https://accounts.example.com/login"),
      { tabId: TAB, frameId: 0 },
    )
    expect(pageModule.sendToDocument).toHaveBeenCalledWith(...TOP_DOCUMENT, {
      type: "fillCode",
      origin: "https://accounts.example.com",
      code: "123456",
    })
  })

  it("delivers nothing when the frame navigated while the code was read", async () => {
    const { providers, calls } = fakeProviders([{ info: accountVault, code }])
    calls.oneTimeCode.mockImplementation(() =>
      setFrame(TAB, 0, "https://attacker.net/"),
    )
    await expect(
      fillCode(providers, TAB, 0, accountVault.id, "item-1"),
    ).rejects.toMatchObject({ code: "pageChanged" })
  })

  it("tells a frame whether a ready vault has codes for it", async () => {
    const withCodes = fakeProviders([
      { info: accountVault, codeLogins: [codeLogin] },
    ])
    expect(await hasCodes(withCodes.providers, TAB, 0)).toBe(true)
    const withoutCodes = fakeProviders([
      { info: accountVault, codeLogins: [] },
      { info: { ...appleVault, status: "locked" } },
    ])
    expect(await hasCodes(withoutCodes.providers, TAB, 0)).toBe(false)
  })

  it("gives code fields the icon while no vault is ready, to offer unlocking", async () => {
    const locked = fakeProviders([
      { info: { ...accountVault, status: "locked" } },
      { info: { ...appleVault, status: "locked" } },
    ])
    expect(await hasCodes(locked.providers, TAB, 0)).toBe(true)
    const none = fakeProviders([])
    expect(await hasCodes(none.providers, TAB, 0)).toBe(false)
  })
})

describe("contentConfig", () => {
  const configFor = async () =>
    contentConfig(fakeProviders([{ info: accountVault }]).providers, TAB, 0)

  it("sends the built-in opt-out to the chosen host only", async () => {
    setFrame(TAB, 0, "https://github.com/login")
    await setFieldFixes("github.com", false)
    expect((await configFor()).disableFieldFixes).toBe(true)
    setFrame(TAB, 0, "https://docs.github.com/")
    expect((await configFor()).disableFieldFixes).toBeUndefined()
    await setFieldFixes("github.com", true)
    setFrame(TAB, 0, "https://github.com/login")
    expect((await configFor()).disableFieldFixes).toBeUndefined()
  })

  it("lets a site's rule turn the menu off or back on", async () => {
    await updateSettings({ sites: [siteEntry({ menuTrigger: "off" })] })
    expect((await configFor()).menuTrigger).toBe("off")
    await updateSettings({
      menuTrigger: "off",
      sites: [siteEntry({ menuTrigger: "click" })],
    })
    expect((await configFor()).menuTrigger).toBe("click")
  })

  it("keeps a page's passkey request for the menu on any site, unless turned off", async () => {
    setFrame(TAB, 0, "https://never-signed-in.example.org/login")
    expect((await configFor()).takeOverPasskeys).toBe(true)
    await updateSettings({ takeOverPasskeys: false })
    expect((await configFor()).takeOverPasskeys).toBe(false)
  })

  it("leaves a site's passkey requests to the browser when its rule says so", async () => {
    await updateSettings({
      sites: [siteEntry({ takeOverPasskeys: false })],
    })
    expect(await configFor()).toMatchObject({
      takeOverPasskeys: false,
      bitwardenPasskeys: false,
    })
  })

  it("turns off on a site whose rule names only vaults that are not there", async () => {
    await updateSettings({ sites: [siteEntry({ vaults: ["apple"] })] })
    expect((await configFor()).active).toBe(false)
    await updateSettings({
      sites: [siteEntry({ vaults: [accountVault.id] })],
    })
    expect((await configFor()).active).toBe(true)
    await updateSettings({ sites: [siteEntry({ vaults: ["bitwarden"] })] })
    expect((await configFor()).active).toBe(true)
  })

  it("leaves passkey requests to the browser on a site whose rule names no Bitwarden vault", async () => {
    const both = fakeProviders([{ info: appleVault }, { info: accountVault }])
    await updateSettings({ sites: [siteEntry({ vaults: ["apple"] })] })
    expect(await contentConfig(both.providers, TAB, 0)).toMatchObject({
      active: true,
      bitwardenPasskeys: false,
    })
    await updateSettings({ sites: [siteEntry({ vaults: [accountVault.id] })] })
    expect(
      (await contentConfig(both.providers, TAB, 0)).bitwardenPasskeys,
    ).toBe(true)
  })

  it("keeps no passkey request for a menu that is off", async () => {
    await updateSettings({ menuTrigger: "off" })
    expect((await configFor()).takeOverPasskeys).toBe(false)
  })
})

describe("markRecent", () => {
  const login = (id: string, username: string) => ({
    id,
    username,
    title: "example.com",
  })
  const apple = { ...appleVault, logins: [login("a1", "other")] }
  const account = {
    ...accountVault,
    logins: [login("b1", "first"), login("b2", "Someone@Example.com")],
  }

  it("puts the login signed in with first in its vault, which keeps its place", () => {
    const vaults = markRecent([apple, account], {
      username: "someone@example.com",
    })
    expect(vaults.map((vault) => vault.id)).toEqual([
      appleVault.id,
      accountVault.id,
    ])
    expect(vaults[1]?.logins.map((l) => [l.id, l.recent ?? false])).toEqual([
      ["b2", true],
      ["b1", false],
    ])
  })

  it("leaves the order alone without a recent sign-in", () => {
    expect(markRecent([apple, account], null)).toEqual([apple, account])
  })
})
