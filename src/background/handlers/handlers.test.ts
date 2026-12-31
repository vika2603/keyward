import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { defaultGeneratorOptions } from "@/lib/generator"
import type { Handlers, Sender } from "@/lib/messaging"
import { AppleProvider } from "@/lib/providers/apple/apple-provider"
import type { AppleState } from "@/lib/providers/apple/helper-session"
import { loginId } from "@/lib/providers/apple/listing"
import { APPLE_VAULT_ID } from "@/lib/providers/apple/vault-id"
import { getSettings, updateSettings } from "@/lib/settings"
import { expectErrorCode } from "@/lib/test-support"
import type { BackgroundApi } from "../api"
import { listHistory } from "../history"
import { HttpAuth } from "../http-auth"
import { MAX_PASSWORD_LENGTH, MAX_URL_LENGTH } from "../limits"
import { menuSuggestion } from "../menu-state"
import { menuSessions, promptSessions } from "../overlays"
import { PasskeyPrompt } from "../passkey-prompt"
import { openPopup as requestPopup, takeRequestedView } from "../popup-window"
import { Providers } from "../providers"
import { rememberGenerated } from "../recent-generated"
import {
  accountVault,
  appleVault,
  fakeProviders,
  idleNamedProviders,
  pageModule,
  setFrame,
} from "../test-support"
import { createHandlers } from "."

vi.mock("../page", async () => (await import("../test-support")).pageModule)

const TAB = 3
const popup = { kind: "popup" } as Sender
const menuFrame = { kind: "menu", tab: { id: TAB }, frameId: 1 } as Sender

/** Calls a handler as the message listener does, so a check that throws becomes a rejection. */
function request<Type extends keyof BackgroundApi>(
  type: Type,
  payload: Record<string, unknown>,
  sender: Sender,
  providers = fakeProviders(accountVault).providers,
): Promise<BackgroundApi[Type]["result"]> {
  const named = idleNamedProviders()
  const handlers: Handlers<BackgroundApi> = createHandlers(
    providers,
    named,
    new HttpAuth(
      providers,
      async () => {},
      async () => {},
    ),
    undefined,
    new PasskeyPrompt(providers, async () => {}),
  )
  return Promise.resolve().then(() =>
    handlers[type].handle(payload as never, sender),
  )
}

function asSender(sender: Sender) {
  return <Type extends keyof BackgroundApi>(
    type: Type,
    payload: Record<string, unknown>,
    providers?: Providers,
  ) => request(type, payload, sender, providers)
}

const fromPopup = asSender(popup)
const fromMenu = asSender(menuFrame)

beforeEach(() => {
  fakeBrowser.reset()
})

describe("popup state", () => {
  it("keeps panel site lookups in their own window without extending idle time", async () => {
    const url = "https://example.test/"
    pageModule.activeTab.mockResolvedValueOnce({ id: TAB, url })
    const { providers } = fakeProviders(accountVault)
    const listed = vi.spyOn(providers, "loginsForPage")
    await request(
      "popup.state",
      { deferCodes: true },
      { ...popup, panelWindowId: 8 },
      providers,
    )
    expect(pageModule.activeTab).toHaveBeenLastCalledWith(8)
    expect(listed.mock.calls[0]?.[1]).toEqual({
      passive: true,
      withoutCodes: true,
    })
  })

  it("names the page without asking any vault when a form needs only that", async () => {
    pageModule.activeTab.mockResolvedValueOnce({
      id: TAB,
      url: "https://example.com/login",
    })
    const { providers } = fakeProviders(accountVault)
    const listed = vi.spyOn(providers, "loginsForPage")
    expect(
      await fromPopup("popup.state", { pageOnly: true }, providers),
    ).toEqual({
      page: { url: "https://example.com/login", host: "example.com" },
      vaults: [],
    })
    expect(listed).not.toHaveBeenCalled()
  })
})

describe("compare current site", () => {
  it.each([
    ["first", "same"],
    ["other", "different"],
    ["", "missing"],
  ])(
    "compares only the selected matching entries (%s)",
    async (password, expected) => {
      const host = "login.example.com"
      pageModule.activeTab.mockResolvedValueOnce({
        id: TAB,
        url: `https://${host}`,
      })
      const login = { id: "a", username: "alice", title: host }
      const { providers, calls } = fakeProviders(
        {
          info: accountVault,
          logins: [login],
          credential: { username: "alice", password: "first" },
        },
        {
          info: appleVault,
          logins: [login],
          credential: { username: "alice", password },
        },
      )
      const entries = [accountVault, appleVault].map((vault) => ({
        vaultId: vault.id,
        loginId: "a",
      }))
      expect(
        await fromPopup(
          "popup.compareSite",
          { host, username: "alice", entries },
          providers,
        ),
      ).toBe(expected)
      expect(calls.credential).toHaveBeenCalledTimes(2)
    },
  )
  it("rejects a stale item before any credential lookup", async () => {
    pageModule.activeTab.mockResolvedValueOnce({
      id: TAB,
      url: "https://example.com",
    })
    const { providers, calls } = fakeProviders(
      {
        info: accountVault,
        logins: [{ username: "alice", title: "A", id: "a" }],
      },
      appleVault,
    )
    await expectErrorCode(
      fromPopup(
        "popup.compareSite",
        {
          host: "example.com",
          username: "alice",
          entries: [accountVault, appleVault].map((vault) => ({
            vaultId: vault.id,
            loginId: "a",
          })),
        },
        providers,
      ),
      "pageChanged",
    )
    expect(calls.credential).not.toHaveBeenCalled()
  })
})
describe("rapid registration field changes", () => {
  const content = {
    kind: "contentScript",
    tab: { id: TAB },
    frameId: 0,
  } as Sender
  it.each(["preview", "close"])(
    "ignores a late password %s after the email menu opens",
    async (late) => {
      const password = {
        tabId: TAB,
        frameId: 0,
        token: "older",
        overlayFrameId: 1,
        kind: "login" as const,
        newPassword: true,
      }
      await menuSessions.set(password)
      const email = await request(
        "content.openMenu",
        { kind: "login", signupField: "email" },
        content,
      )
      if (late === "preview")
        await menuSuggestion(password, new URL("https://example.test/signup"))
      else
        await request("content.closeMenu", { token: password.token }, content)
      expect(await menuSessions.get(TAB)).toMatchObject({
        ...email,
        signupField: "email",
      })
    },
  )
})

describe("connecting from a field menu", () => {
  it.each([appleVault, accountVault])(
    "keeps the original field menu while connecting $kind",
    async (vault) => {
      vi.spyOn(fakeBrowser.action, "openPopup").mockResolvedValue()
      const { providers } = fakeProviders(vault)
      const session = {
        tabId: TAB,
        frameId: 2,
        overlayFrameId: 1,
        kind: "login",
        token: "original",
      } as const
      await menuSessions.set(session)
      await fromMenu(
        "menu.connect",
        { token: session.token, vaultId: vault.id },
        providers,
      )
      expect(await menuSessions.get(TAB)).toEqual(session)
      expect(await fromPopup("popup.takeView", {}, providers)).toEqual({
        name: "connect",
        kind: vault.kind,
        vaultId: vault.id,
        fromMenu: true,
      })
    },
  )

  /** Handlers over a helper that answers with `state` and never reaches a real one. */
  function appleHandlers(state: AppleState) {
    const named = idleNamedProviders()
    const setEnabled = vi
      .spyOn(named.apple.helper, "setEnabled")
      .mockResolvedValue()
    const startPairing = vi
      .spyOn(named.apple.helper, "startPairing")
      .mockResolvedValue()
    vi.spyOn(named.apple.helper, "getState").mockReturnValue(state)
    const { providers } = fakeProviders()
    const handlers = createHandlers(
      providers,
      named,
      new HttpAuth(
        providers,
        async () => {},
        async () => {},
      ),
      undefined,
      new PasskeyPrompt(providers, async () => {}),
    )
    return { handlers, setEnabled, startPairing, named }
  }
  const notSetUp: AppleState = { phase: "unavailable", problem: "notSetUp" }

  it("checks the setup apart from the session and the switch", async () => {
    const { handlers, setEnabled, named } = appleHandlers({ phase: "paired" })
    const missing = {
      reached: false,
      problem: "notSetUp",
      error: "gone",
    } as const
    vi.spyOn(named.apple.helper, "checkSetup").mockResolvedValue(missing)
    await expect(
      handlers["apple.checkSetup"].handle(null as never, popup),
    ).resolves.toEqual(missing)
    expect(setEnabled).not.toHaveBeenCalled()
    expect((await getSettings()).appleEnabled).toBe(false)
  })

  it("turns Passwords on when pairing starts on a Mac with the setup", async () => {
    const { handlers, startPairing } = appleHandlers({ phase: "unpaired" })
    await handlers["apple.startPairing"].handle(
      { restart: false } as never,
      popup,
    )
    expect(startPairing).toHaveBeenCalledOnce()
    expect((await getSettings()).appleEnabled).toBe(true)
  })

  it("asks for no pairing code while this Mac lacks the setup", async () => {
    const { handlers, startPairing } = appleHandlers(notSetUp)
    await expect(
      handlers["apple.startPairing"].handle({ restart: false } as never, popup),
    ).resolves.toEqual(notSetUp)
    expect(startPairing).not.toHaveBeenCalled()
    expect((await getSettings()).appleEnabled).toBe(false)
  })
})

describe("the welcome page", () => {
  const handlers = () => {
    const { providers } = fakeProviders()
    const named = idleNamedProviders()
    return createHandlers(
      providers,
      named,
      new HttpAuth(
        providers,
        async () => {},
        async () => {},
      ),
      undefined,
      new PasskeyPrompt(providers, async () => {}),
    )
  }

  it("lets the welcome page sign in and check Passwords, and nothing more", () => {
    const all = handlers()
    const connecting = [
      "bitwarden.accounts",
      "bitwarden.signIn",
      "bitwarden.passwordsLogins",
      "bitwarden.passwordsAvailability",
      "bitwarden.signInFromPasswords",
      "bitwarden.submitSecondStep",
      "bitwarden.signInWithSecurityKey",
      "apple.checkSetup",
      "apple.pairInPopup",
    ] as const
    for (const type of connecting)
      expect(all[type].allow).toContain("welcomePage")
    const others = [
      "bitwarden.unlock",
      "bitwarden.signOut",
      "bitwarden.sync",
      "apple.startPairing",
      "apple.submitCode",
    ] as const
    for (const type of others)
      expect(all[type].allow).not.toContain("welcomePage")
  })

  it("opens the popup for the welcome page only", async () => {
    const all = handlers()
    expect(all["welcome.openPopup"].allow).toEqual(["welcomePage"])
    const openPopup = vi
      .spyOn(fakeBrowser.action, "openPopup")
      .mockResolvedValue()
    await all["welcome.openPopup"].handle(
      null as never,
      {
        kind: "welcomePage",
      } as Sender,
    )
    expect(openPopup).toHaveBeenCalledOnce()
  })

  it("opens the popup on the pairing with Passwords for a page that signs in, to close once paired", async () => {
    const all = handlers()
    expect(all["apple.pairInPopup"].allow).toEqual(["options", "welcomePage"])
    const openPopup = vi
      .spyOn(fakeBrowser.action, "openPopup")
      .mockResolvedValue()
    await all["apple.pairInPopup"].handle(
      null as never,
      {
        kind: "options",
      } as Sender,
    )
    expect(openPopup).toHaveBeenCalledOnce()
    expect(await takeRequestedView()).toEqual({
      name: "connect",
      kind: "apple",
      vaultId: "apple",
      fromMenu: true,
    })
  })
})

describe("request checks", () => {
  it("takes a security key's token only from Keyward's own window of the web vault", async () => {
    await expectErrorCode(
      fromPopup("bitwarden.submitSecondStep", {
        method: "securityKey",
        code: "{}",
      }),
      "invalidInput",
    )
  })

  it("runs item actions on the provider owning the named vault with its trace context", async () => {
    const { providers } = fakeProviders(accountVault)
    const provider = providers.providerOf(accountVault.id)
    const archive = vi.fn(async function (this: typeof provider) {
      expect(this).toBe(provider)
    })
    provider.archive = archive
    await request(
      "popup.archiveItem",
      { vaultId: accountVault.id, itemId: "entry" },
      { ...popup, activityId: 17 },
      providers,
    )
    expect(archive).toHaveBeenCalledWith(accountVault.id, "entry", 17)
  })

  it("refuses a vault ID that is not text as invalid input", async () => {
    for (const vaultId of [42, null, { id: accountVault.id }]) {
      await expectErrorCode(
        fromPopup("popup.details", { vaultId, loginId: "item-1" }),
        "invalidInput",
      )
    }
  })

  it("takes a long site address alike for save targets, saving and the generator's history", async () => {
    const site = `https://example.com/${"path/".repeat(300)}`
    const { providers, calls } = fakeProviders(accountVault)
    const { targets } = await fromPopup(
      "popup.saveTargets",
      { site },
      providers,
    )
    expect(targets).toHaveLength(1)
    await fromPopup(
      "popup.saveLogin",
      {
        vaultId: accountVault.id,
        site,
        username: "someone",
        password: "typed-password",
      },
      providers,
    )
    expect(calls.save).toHaveBeenCalledOnce()
    await fromPopup("generator.record", {
      password: "generated-password",
      site,
    })
    expect(await listHistory()).toEqual([
      expect.objectContaining({ host: "example.com" }),
    ])
  })

  it("tells for each save target whether it keeps a login's details and needs a password", async () => {
    const { providers } = fakeProviders(appleVault, accountVault)
    const { targets } = await fromPopup(
      "popup.saveTargets",
      { site: "https://example.com/" },
      providers,
    )
    expect(targets).toEqual([
      {
        ...appleVault,
        keepsLoginDetails: false,
        needsPassword: true,
        needsUsernameAndSite: true,
      },
      {
        ...accountVault,
        keepsLoginDetails: true,
        needsPassword: false,
        needsUsernameAndSite: false,
      },
    ])
  })

  it("allows only named Bitwarden logins to omit the website", async () => {
    const { providers, calls } = fakeProviders(accountVault, appleVault)
    const save = (vaultId: string, site: string, name: string) =>
      fromPopup(
        "popup.saveLogin",
        { vaultId, site, username: "", password: "secret", details: { name } },
        providers,
      )
    await expectErrorCode(save(appleVault.id, "", "Server"), "invalidSite")
    await expectErrorCode(
      save(accountVault.id, "bad host", "Server"),
      "invalidSite",
    )
    await expectErrorCode(save(accountVault.id, " ", " "), "invalidInput")
    await save(accountVault.id, " ", "Server")
    expect(calls.save).toHaveBeenCalledOnce()
    expect(calls.save).toHaveBeenCalledWith(
      accountVault.id,
      expect.objectContaining({ url: null }),
      undefined,
    )
  })

  it("saves a login with a username and no password, but not one with neither", async () => {
    const site = "https://example.com/"
    const { providers, calls } = fakeProviders(accountVault)
    const save = (username: string) =>
      fromPopup(
        "popup.saveLogin",
        { vaultId: accountVault.id, site, username, password: "" },
        providers,
      )
    await save("someone")
    expect(calls.save).toHaveBeenCalledWith(
      accountVault.id,
      expect.objectContaining({ username: "someone", password: "" }),
      undefined,
    )
    await expectErrorCode(save("  "), "invalidInput")
    expect(calls.save).toHaveBeenCalledOnce()
  })

  it("hands the vault the attempt a form's Save names, so a repeated Save can find an earlier copy", async () => {
    const { providers, calls } = fakeProviders(accountVault)
    const payload = {
      vaultId: accountVault.id,
      site: "https://example.com/",
      username: "someone",
      password: "secret",
      attempt: "form-1",
    }
    await fromPopup("popup.saveLogin", payload, providers)
    expect(calls.save).toHaveBeenCalledWith(
      accountVault.id,
      expect.objectContaining({ username: "someone" }),
      "form-1",
    )
  })

  it("hands the vault the attempt a note form's Save names", async () => {
    const { providers } = fakeProviders(accountVault)
    const saveNote = vi.fn(async () => {})
    providers.providerOf(accountVault.id).saveNote = saveNote
    const note = { name: "Door", text: "Code 1234", customFields: [] }

    await fromPopup(
      "popup.saveNote",
      { vaultId: accountVault.id, note, attempt: "note-form-1" },
      providers,
    )

    expect(saveNote).toHaveBeenCalledWith(
      accountVault.id,
      expect.objectContaining({ name: "Door", text: "Code 1234" }),
      "note-form-1",
    )
  })

  it("hands the target vault the attempt a transfer names, for a login and a note", async () => {
    const otherAccount = { ...accountVault, id: "bitwarden:b" }
    const { providers, calls } = fakeProviders(
      {
        info: accountVault,
        credential: { username: "alice", password: "secret" },
        details: {
          username: "alice",
          uris: ["https://example.com"],
          hasCode: false,
          secretsWithheld: false,
          editable: false,
        },
      },
      otherAccount,
    )
    providers.providerOf(accountVault.id).note = async () => ({
      name: "Door",
      text: "Code 1234",
      withheld: false,
      editable: false,
    })
    const saveNote = vi.fn(async () => {})
    providers.providerOf(otherAccount.id).saveNote = saveNote
    const between = {
      sourceVaultId: accountVault.id,
      targetVaultId: otherAccount.id,
      move: false,
    }

    await fromPopup(
      "popup.transferLogin",
      {
        ...between,
        loginId: "mail",
        conflict: "create",
        attempt: "login-transfer-1",
      },
      providers,
    )
    await fromPopup(
      "popup.transferNote",
      { ...between, noteId: "door", attempt: "note-transfer-1" },
      providers,
    )

    expect(calls.save).toHaveBeenCalledWith(
      otherAccount.id,
      expect.objectContaining({ username: "alice", password: "secret" }),
      "login-transfer-1",
    )
    expect(saveNote).toHaveBeenCalledWith(
      otherAccount.id,
      expect.objectContaining({ name: "Door", text: "Code 1234" }),
      "note-transfer-1",
    )
  })

  it("offers to save a submitted login with a password as long as a vault keeps, and saves it", async () => {
    setFrame(TAB, 0, "https://example.com/login")
    const password = "p".repeat(MAX_PASSWORD_LENGTH)
    const { providers, calls } = fakeProviders(accountVault)
    const contentScript = {
      kind: "contentScript",
      tab: { id: TAB },
      frameId: 0,
    } as Sender
    await request(
      "content.submitted",
      { username: "someone", password },
      contentScript,
      providers,
    )
    const session = await promptSessions.get(TAB)
    expect(session).toMatchObject({ mode: "save", password })

    const savePrompt = {
      kind: "savePrompt",
      tab: { id: TAB },
      frameId: 2,
    } as Sender
    await request(
      "prompt.confirm",
      {
        token: session?.token,
        targetId: accountVault.id,
        username: "someone",
        password,
        name: "",
        folderId: null,
      },
      savePrompt,
      providers,
    )
    expect(calls.save).toHaveBeenCalledWith(
      accountVault.id,
      expect.objectContaining({ password }),
      expect.any(String),
    )
  })

  it("does not copy the empty password of a login without one", async () => {
    const { providers } = fakeProviders({
      info: accountVault,
      credential: { username: "someone", password: "" },
    })
    await expectErrorCode(
      fromPopup(
        "popup.copyPassword",
        { vaultId: accountVault.id, loginId: "item-1" },
        providers,
      ),
      "noPassword",
    )
  })

  it("updates a login's password with the username typed, or else the login's own", async () => {
    const { providers, calls } = fakeProviders({
      info: appleVault,
      details: {
        username: "old",
        uris: ["example.com"],
        hasCode: false,
        secretsWithheld: false,
        editable: false,
        canUpdatePassword: true,
      },
    })
    const update = (username?: string) =>
      fromPopup(
        "popup.updatePassword",
        { vaultId: appleVault.id, loginId: "item-1", password: "pw", username },
        providers,
      )
    expect(await update("new")).toEqual({ loginId: "item-1", confirmed: true })
    await update("  ")
    await update()
    expect(
      calls.update.mock.calls.map(([, , login]) => login.username),
    ).toEqual(["new", "old", "old"])
  })

  it("requires a web address for password edits but allows syncing to a login without one", async () => {
    const { providers, calls } = fakeProviders({
      info: accountVault,
      credential: { username: "alice", password: "newest" },
      details: {
        username: "alice",
        uris: ["ssh://bastion"],
        hasCode: false,
        secretsWithheld: false,
        editable: true,
      },
    })
    await expectErrorCode(
      fromPopup(
        "popup.updatePassword",
        { vaultId: accountVault.id, loginId: "target", password: "newest" },
        providers,
      ),
      "invalidSite",
    )
    expect(calls.update).not.toHaveBeenCalled()

    await fromPopup(
      "popup.syncConflict",
      {
        sourceVaultId: accountVault.id,
        sourceLoginId: "source",
        targetVaultId: accountVault.id,
        targetLoginId: "target",
      },
      providers,
    )
    expect(calls.update).toHaveBeenCalledWith(accountVault.id, "target", {
      username: "alice",
      password: "newest",
      url: null,
    })
  })

  describe("setting up a login's code", () => {
    function setUpCode(uris: string[], key: string) {
      const { providers, calls } = fakeProviders({
        info: appleVault,
        details: {
          username: "alice",
          uris,
          hasCode: false,
          secretsWithheld: false,
          editable: false,
        },
      })
      const result = fromPopup(
        "popup.setUpLoginCode",
        { vaultId: appleVault.id, loginId: "item-1", key },
        providers,
      )
      return { result, calls }
    }

    it("refuses a login without a web address", async () => {
      const { result, calls } = setUpCode(["ssh://bastion"], "JBSWY3DPEHPK3PXP")
      await expectErrorCode(result, "invalidSite")
      expect(calls.setUpCode).not.toHaveBeenCalled()
    })

    it("validates addresses after the first web address", async () => {
      const { result, calls } = setUpCode(
        ["https://example.com", "x".repeat(MAX_URL_LENGTH + 1)],
        "JBSWY3DPEHPK3PXP",
      )
      await expectErrorCode(result, "invalidInput")
      expect(calls.setUpCode).not.toHaveBeenCalled()
    })

    it("refuses a key it cannot read", async () => {
      const { result, calls } = setUpCode(
        ["https://example.com/login"],
        "steam://JBSWY3DPEHPK3PXP",
      )
      await expectErrorCode(result, "invalidCodeKey")
      expect(calls.setUpCode).not.toHaveBeenCalled()
    })

    it("hands the vault the key as an otpauth address named after the site and the user", async () => {
      const { result, calls } = setUpCode(
        [
          "ssh://bastion",
          "https://accounts.example.com/login",
          "https://example.com",
        ],
        "JBSWY3DPEHPK3PXP",
      )
      await expect(result).resolves.toBeNull()
      expect(calls.setUpCode).toHaveBeenCalledOnce()
      const [vaultId, itemId, site, keyUri] =
        calls.setUpCode.mock.calls[0] ?? []
      expect([vaultId, itemId, String(site)]).toEqual([
        appleVault.id,
        "item-1",
        "https://accounts.example.com/login",
      ])
      const address = new URL(String(keyUri))
      expect(address.protocol).toBe("otpauth:")
      expect(address.searchParams.get("issuer")).toBe("accounts.example.com")
      expect(address.searchParams.get("secret")).toBe("JBSWY3DPEHPK3PXP")
      expect(decodeURIComponent(address.pathname)).toMatch(/:alice$/)
    })
  })

  it("does not give a login's password to another when it has none", async () => {
    const { providers, calls } = fakeProviders(
      {
        info: appleVault,
        credential: { username: "someone", password: "" },
      },
      accountVault,
    )
    await expectErrorCode(
      fromPopup(
        "popup.syncConflict",
        {
          sourceVaultId: appleVault.id,
          sourceLoginId: "item-1",
          targetVaultId: accountVault.id,
          targetLoginId: "item-2",
        },
        providers,
      ),
      "noPassword",
    )
    expect(calls.update).not.toHaveBeenCalled()
  })

  it("gives a login's password to another login of its own vault, but not to itself", async () => {
    const { providers, calls } = fakeProviders({
      info: accountVault,
      credential: { username: "alice", password: "newest" },
      details: {
        username: "alice",
        uris: ["https://example.com"],
        hasCode: false,
        secretsWithheld: false,
        editable: true,
      },
    })
    const sync = (targetLoginId: string) =>
      fromPopup(
        "popup.syncConflict",
        {
          sourceVaultId: accountVault.id,
          sourceLoginId: "mail",
          targetVaultId: accountVault.id,
          targetLoginId,
        },
        providers,
      )

    await sync("bank")
    await expectErrorCode(sync("mail"), "invalidInput")
    expect(
      calls.update.mock.calls.map(([vaultId, updatedId, updated]) => [
        vaultId,
        updatedId,
        updated.password,
      ]),
    ).toEqual([[accountVault.id, "bank", "newest"]])
  })

  it("checks a password the popup has read without asking the vault for it again", async () => {
    const { providers, calls } = fakeProviders({
      info: appleVault,
      credential: { username: "someone", password: "read-from-the-vault" },
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("")),
    )
    try {
      const login = { vaultId: appleVault.id, loginId: "login" }
      expect(
        await fromPopup(
          "popup.checkBreach",
          { ...login, password: "read-by-the-popup" },
          providers,
        ),
      ).toEqual({ count: 0 })
      expect(calls.credential).not.toHaveBeenCalled()

      await fromPopup("popup.checkBreach", login, providers)
      expect(calls.credential).toHaveBeenCalledOnce()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("opens the popup on the connect view of a vault waiting for the user", async () => {
    const { providers } = fakeProviders(
      { ...appleVault, status: "locked", awaitingUser: true },
      accountVault,
    )
    expect(await fromPopup("popup.takeView", {}, providers)).toEqual({
      name: "connect",
      kind: "apple",
    })
  })

  it("offers a picked authenticator key to the vaults that take one, as each takes it", async () => {
    await fakeBrowser.storage.session.set({
      "codeSetup.pending": {
        uri: "otpauth://totp/Example:someone?secret=JBSWY3DPEHPK3PXP&issuer=Example",
        pageUrl: "https://example.com/security",
        at: Date.now(),
      },
    })
    const lockedAccount = {
      ...accountVault,
      id: "bitwarden:b",
      status: "locked" as const,
    }
    const noCodes = { ...accountVault, id: "bitwarden:c" }
    const { providers, calls } = fakeProviders(
      { info: appleVault, codeSetup: "app" },
      { info: accountVault, codeSetup: "login" },
      { info: lockedAccount, codeSetup: "login" },
      noCodes,
    )
    const setup = await fromPopup("popup.codeSetup", {}, providers)
    expect(setup.apple).toBe(true)
    expect(setup.appVaultIds).toEqual([appleVault.id])
    expect(setup.vaults.map((vault) => vault.id)).toEqual([accountVault.id])
    expect(setup.locked.map((vault) => vault.id)).toEqual([lockedAccount.id])

    await fromPopup("popup.setUpCode", { vaultId: appleVault.id }, providers)
    expect(calls.setUpCode).toHaveBeenCalledWith(
      appleVault.id,
      null,
      new URL("https://example.com/security"),
      expect.stringMatching(/^otpauth:/),
    )
  })

  it("keeps unlock available without offering another origin's login details in a registration frame", async () => {
    setFrame(TAB, 0, "https://www.example.com")
    setFrame(TAB, 2, "https://accounts.example.com/register")
    const session = {
      tabId: TAB,
      frameId: 2,
      overlayFrameId: 1,
      kind: "login",
      token: "embedded",
      newPassword: true,
    } as const
    await menuSessions.set(session)
    const { providers } = fakeProviders({ ...accountVault, status: "locked" })
    const list = vi.spyOn(providers, "loginsForPage")
    const data = await fromMenu(
      "menu.state",
      { token: session.token, part: "accounts" },
      providers,
    )
    expect(data).toMatchObject({ vaults: [{ status: "locked", logins: [] }] })
    expect(list).not.toHaveBeenCalled()
  })

  it("only opens details for a new-password menu, leaving the popup to recheck the origin", async () => {
    vi.spyOn(fakeBrowser.action, "openPopup").mockResolvedValue()
    setFrame(TAB, 0, "https://example.com/register")
    const session = {
      tabId: TAB,
      frameId: 0,
      overlayFrameId: 1,
      kind: "login",
      token: "current",
    } as const
    const choice = {
      token: session.token,
      vaultId: accountVault.id,
      loginId: "entry",
    }
    await menuSessions.set(session)
    await expectErrorCode(fromMenu("menu.viewLogin", choice), "invalidInput")
    await menuSessions.set({ ...session, newPassword: true })
    await fromMenu("menu.viewLogin", choice)
    expect(await takeRequestedView()).toEqual({
      name: "menuLogin",
      tabId: TAB,
      origin: "https://example.com",
      vaultId: accountVault.id,
      loginId: "entry",
      edit: false,
    })
  })

  it("offers a suggested password within what the field and the site allow", async () => {
    setFrame(TAB, 0, "https://mail.163.com/register")
    const contentScript = {
      kind: "contentScript",
      tab: { id: TAB },
      frameId: 0,
    } as Sender
    const { token } = await request(
      "content.openMenu",
      {
        kind: "login",
        newPassword: true,
        // The page writes these; a malformed part is left out.
        fieldRules: { rules: 5, minLength: -1, maxLength: 12 },
      },
      contentScript,
    )
    const state = await fromMenu("menu.state", { token })
    // Apple's list allows 6 to 16 characters on 163.com; the field allows 12.
    expect(state.suggestion).toHaveLength(12)

    // Reopening the menu on the same tab/site (e.g. confirm password) reuses the cached suggestion.
    const { token: secondToken } = await request(
      "content.openMenu",
      { kind: "login", newPassword: true },
      contentScript,
    )
    const secondState = await fromMenu("menu.state", { token: secondToken })
    expect(secondState.suggestion).toBe(state.suggestion)

    // Regenerating produces a fresh password and updates the tab cache.
    const regen = await fromMenu("menu.regenerateSuggestion", {
      token: secondToken,
    })
    expect(regen.suggestion).toBeTruthy()
    expect(regen.suggestion).not.toBe(state.suggestion)
    expect(regen).toMatchObject({ unfilledPreview: true })

    // An already-used password remains available for confirmation, but must
    // not appear early like a new preview, even after changing the site rule.
    await rememberGenerated(
      TAB,
      "163.com",
      new URL("https://mail.163.com/register"),
      regen.suggestion,
      true,
    )
    await updateSettings({
      sites: [
        {
          site: "163.com",
          rules: [],
          behavior: { generator: { ...defaultGeneratorOptions, length: 10 } },
        },
      ],
    })
    const confirmation = await request(
      "content.openMenu",
      { kind: "login", newPassword: true },
      contentScript,
    )
    expect(await fromMenu("menu.state", confirmation)).toMatchObject({
      suggestion: regen.suggestion,
      unfilledPreview: false,
    })
  })

  it("updates a GitHub preview after a rule change, including inside an open menu", async () => {
    setFrame(TAB, 0, "https://github.com/signup")
    const content = {
      kind: "contentScript",
      tab: { id: TAB },
      frameId: 0,
    } as Sender
    const open = async () =>
      await request(
        "content.openMenu",
        { kind: "login", newPassword: true },
        content,
      )
    const read = async (session: { token: string }) =>
      (await fromMenu("menu.state", session)).suggestion
    const first = await open()
    expect(await read(first)).toHaveLength(20)
    const generator = { ...defaultGeneratorOptions, length: 10, symbols: false }
    await updateSettings({
      rules: [{ id: "short", name: "Password rule", behavior: { generator } }],
      sites: [{ site: "github.com", behavior: {}, rules: ["short"] }],
    })
    const changed = await read(first)
    expect(changed).toMatch(/^[A-Za-z0-9]{10}$/)
    expect(await read(await open())).toBe(changed)
    setFrame(TAB, 0, "https://id.github.com/signup")
    const sibling = await read(await open())
    expect(sibling).toMatch(/^[A-Za-z0-9]{10}$/)
    expect(sibling).not.toBe(changed)
    await updateSettings({ sites: [] })
    expect(await read(await open())).toHaveLength(20)
  })

  it("applies prose requirements locally, never replaces an existing rule, and leaves defaults alone", async () => {
    const host = "signup.example.org"
    setFrame(TAB, 0, `https://${host}/join`)
    const content = {
      kind: "contentScript",
      tab: { id: TAB },
      frameId: 0,
    } as Sender
    const { token } = await request(
      "content.openMenu",
      {
        kind: "login",
        newPassword: true,
        fieldRules: { hints: { min: 8, max: 16, alphanumeric: true } },
      },
      content,
    )
    const preview = await fromMenu("menu.state", { token, part: "initial" })
    expect(preview.suggestion).toMatch(/^[a-zA-Z0-9]{16}$/)
    expect((await getSettings()).sites).toEqual([])
    await fromMenu("menu.rememberRule", {
      token,
      suggestion: preview.suggestion,
    })
    expect((await getSettings()).sites).toMatchObject([
      { site: host, behavior: { generator: { length: 16, symbols: false } } },
    ])
    expect(
      await fromMenu("menu.state", { token, part: "initial" }),
    ).toMatchObject({ suggestion: preview.suggestion, sitePassword: true })
    await updateSettings({
      sites: [
        {
          site: host,
          rules: [],
          behavior: { generator: { ...defaultGeneratorOptions, length: 23 } },
        },
      ],
    })
    await expectErrorCode(
      fromMenu("menu.rememberRule", { token, suggestion: preview.suggestion }),
      "pageChanged",
    )
    expect(
      await fromMenu("menu.state", { token, part: "initial" }),
    ).toMatchObject({ suggestion: expect.stringMatching(/^.{23}$/) })
  })

  it("honors explicit overrides ahead of bundled defaults but still respects field limits", async () => {
    setFrame(TAB, 0, "https://mail.163.com/register")
    await updateSettings({
      sites: [
        {
          site: "163.com",
          rules: [],
          behavior: { generator: { ...defaultGeneratorOptions, length: 22 } },
        },
      ],
    })
    const content = {
      kind: "contentScript",
      tab: { id: TAB },
      frameId: 0,
    } as Sender
    const { token } = await request(
      "content.openMenu",
      { kind: "login", newPassword: true },
      content,
    )
    expect(await fromMenu("menu.state", { token })).toMatchObject({
      suggestion: expect.stringMatching(/^.{22}$/),
    })
    const constrained = await request(
      "content.openMenu",
      { kind: "login", newPassword: true, fieldRules: { maxLength: 12 } },
      content,
    )
    expect(
      await fromMenu("menu.state", { token: constrained.token }),
    ).toMatchObject({ suggestion: expect.stringMatching(/^.{12}$/) })
  })

  it("does not reuse an unfilled preview when the field changes its character rules", async () => {
    setFrame(TAB, 0, "https://example.com/signup")
    const content = {
      kind: "contentScript",
      tab: { id: TAB },
      frameId: 0,
    } as Sender
    async function preview(rules: string) {
      const session = await request(
        "content.openMenu",
        { kind: "login", newPassword: true, fieldRules: { rules } },
        content,
      )
      return fromMenu("menu.state", session)
    }
    expect(await preview("allowed: digit;")).toMatchObject({
      suggestion: expect.stringMatching(/^[0-9]+$/),
    })
    expect(await preview("allowed: lower;")).toMatchObject({
      suggestion: expect.stringMatching(/^[a-z]+$/),
    })
  })

  it("refuses a menu height that is not a number", async () => {
    await menuSessions.set({
      tabId: TAB,
      frameId: 0,
      token: "menu-token",
      overlayFrameId: null,
      kind: "login",
    })
    await expectErrorCode(
      fromMenu("menu.resize", { token: "menu-token", height: "tall" }),
      "invalidInput",
    )
    expect(pageModule.sendToFrame).not.toHaveBeenCalled()
  })
})

describe("using a login found by search on the active page", () => {
  const page = "https://vault.alpha.ts.net/login"
  const appleLogin = loginId("me", "vault.example.cc")

  /** Passwords with one login, saved for vault.example.cc, and the helper's answers made up; it lists a site's logins for any host of it. */
  function passwordsWithOneLogin(): Providers {
    const apple = new AppleProvider()
    vi.spyOn(apple.helper, "enabled", "get").mockReturnValue(true)
    vi.spyOn(apple.helper, "getState").mockReturnValue({ phase: "paired" })
    vi.spyOn(apple.api, "listCodes").mockResolvedValue([])
    vi.spyOn(apple.api, "listLogins").mockImplementation(async (host) => ({
      logins: host.endsWith("example.cc")
        ? [
            {
              username: "me",
              site: "vault.example.cc",
              sites: ["vault.example.cc"],
            },
          ]
        : [],
      neverSaved: false,
    }))
    return new Providers([apple])
  }

  beforeEach(() => {
    pageModule.activeTab.mockResolvedValue({ id: TAB, url: page })
  })

  it("does not link a site after the panel switched to a different page", async () => {
    const providers = passwordsWithOneLogin()
    await expectErrorCode(
      request(
        "popup.linkToPage",
        {
          vaultId: APPLE_VAULT_ID,
          loginId: appleLogin,
          pageHost: "old.example.test",
        },
        { ...popup, panelWindowId: 8 },
        providers,
      ),
      "pageChanged",
    )
    expect((await getSettings()).equivalentDomains).toEqual([])
  })

  it("makes the two sites equivalent domains, after which the page offers the login", async () => {
    const providers = passwordsWithOneLogin()
    const ids = { vaultId: APPLE_VAULT_ID, loginId: appleLogin }
    expect(await fromPopup("popup.pageLink", ids, providers)).toEqual({
      pageHost: "vault.alpha.ts.net",
      loginHost: "vault.example.cc",
    })
    await fromPopup("popup.linkToPage", ids, providers)
    expect((await getSettings()).equivalentDomains).toEqual([
      ["alpha.ts.net", "example.cc"],
    ])
    expect(await fromPopup("popup.pageLink", ids, providers)).toBeNull()
  })

  it("offers no link on a page whose site rules leave out the login's vault", async () => {
    const providers = passwordsWithOneLogin()
    await updateSettings({
      sites: [
        {
          site: "vault.alpha.ts.net",
          rules: [],
          behavior: { vaults: ["bitwarden"] },
        },
      ],
    })
    const ids = { vaultId: APPLE_VAULT_ID, loginId: appleLogin }
    expect(await fromPopup("popup.pageLink", ids, providers)).toBeNull()
  })

  it("joins the page only with a web address the login is saved for", async () => {
    const savedFor = (uris: string[]) =>
      fakeProviders({
        info: accountVault,
        details: {
          username: "me",
          uris,
          hasCode: false,
          secretsWithheld: false,
          editable: true,
        },
      }).providers
    const ids = { vaultId: accountVault.id, loginId: "item-1" }
    const appOnly = savedFor(["androidapp://com.example.app"])
    expect(await fromPopup("popup.pageLink", ids, appOnly)).toBeNull()
    const appAndSite = savedFor([
      "androidapp://com.example.app",
      "vault.example.cc/login",
    ])
    expect(await fromPopup("popup.pageLink", ids, appAndSite)).toEqual({
      pageHost: "vault.alpha.ts.net",
      loginHost: "vault.example.cc",
    })
  })

  it("undoes only the new domain pair if checking the link fails during another edit", async () => {
    const providers = passwordsWithOneLogin()
    const other = ["other.org", "other.net"]
    vi.spyOn(providers, "loginsForPage")
      .mockResolvedValueOnce([])
      .mockImplementationOnce(async () => {
        const { equivalentDomains } = await getSettings()
        await updateSettings({
          equivalentDomains: [...equivalentDomains, other],
        })
        throw new Error("Lookup interrupted")
      })
    await expect(
      fromPopup(
        "popup.linkToPage",
        { vaultId: APPLE_VAULT_ID, loginId: appleLogin },
        providers,
      ),
    ).rejects.toThrow("Lookup interrupted")
    expect((await getSettings()).equivalentDomains).toEqual([other])
  })

  it("takes the group back when the page would still not offer the login", async () => {
    const before = [["other.org", "other.net"]]
    await updateSettings({ equivalentDomains: before })
    const { providers } = fakeProviders({
      info: accountVault,
      details: {
        username: "me",
        uris: ["https://vault.example.cc"],
        hasCode: false,
        secretsWithheld: false,
        editable: true,
      },
    })
    await expectErrorCode(
      fromPopup(
        "popup.linkToPage",
        { vaultId: accountVault.id, loginId: "item-1" },
        providers,
      ),
      "linkIneffective",
    )
    expect((await getSettings()).equivalentDomains).toEqual(before)
  })
})

describe("opening a right-clicked login", () => {
  const open = async (vaultId: string) => {
    vi.spyOn(fakeBrowser.action, "openPopup").mockResolvedValue()
    await requestPopup({
      name: "menuLogin",
      tabId: TAB,
      origin: "https://example.com",
      vaultId,
      loginId: "chosen",
      edit: true,
    })
  }
  it.each([appleVault, accountVault])(
    "resolves the current $kind login and respects a change in permissions",
    async (info) => {
      const { providers } = fakeProviders(info)
      pageModule.activeTab.mockResolvedValue({
        id: TAB,
        url: "https://example.com/login",
      })
      const login = {
        id: "chosen",
        title: "Updated",
        username: "alice",
        canUpdatePassword: true,
      }
      const list = vi
        .spyOn(providers.providerOf(info.id), "logins")
        .mockResolvedValue([login])
      await open(info.id)
      expect(await fromPopup("popup.takeView", {}, providers)).toEqual({
        name: info.kind === "apple" ? "editCredentials" : "edit",
        vault: info,
        login,
      })
      list.mockResolvedValue([
        {
          ...login,
          canUpdatePassword: false,
          grouping: {
            organizationId: "o",
            folderId: null,
            collectionReadOnly: true,
            collectionIds: ["c"],
          },
        },
      ])
      await open(info.id)
      expect(await fromPopup("popup.takeView", {}, providers)).toMatchObject({
        name: "detail",
      })
    },
  )
  it("does not revive a stale menu on another page or after a lock", async () => {
    const { providers } = fakeProviders(accountVault)
    const list = vi.spyOn(providers.providerOf(accountVault.id), "logins")
    pageModule.activeTab.mockResolvedValue({
      id: TAB,
      url: "https://other.example.com/",
    })
    await open(accountVault.id)
    expect(await fromPopup("popup.takeView", {}, providers)).toEqual({
      name: "main",
      fresh: true,
    })
    pageModule.activeTab.mockResolvedValue({
      id: TAB,
      url: "https://example.com/",
    })
    vi.spyOn(providers, "vaultsForPage").mockResolvedValue([
      { ...accountVault, status: "locked" },
    ])
    await open(accountVault.id)
    expect(await fromPopup("popup.takeView", {}, providers)).toEqual({
      name: "main",
      fresh: true,
    })
    expect(list).not.toHaveBeenCalled()
  })
})
