import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { diagnostics } from "@/lib/diagnostics"
import { AppleProvider } from "@/lib/providers/apple/apple-provider"
import { HelperCapabilities } from "@/lib/providers/apple/helper-capabilities"
import { Cmd } from "@/lib/providers/apple/protocol"
import { vaultIdOf } from "@/lib/providers/bitwarden/vault-id"
import {
  type LoginSummary,
  VaultError,
  type VaultInfo,
  type VaultProvider,
} from "@/lib/providers/types"
import { updateSettings } from "@/lib/settings"
import { popupItemHandlers } from "./handlers/popup-items"
import { Providers } from "./providers"
import { appleVault, fakeProviders } from "./test-support"

const VAULT: VaultInfo = {
  id: vaultIdOf("account"),
  kind: "bitwarden",
  label: "someone@example.com",
  status: "ready",
}

/** A provider whose methods read its own fields, as the real ones do. */
class ListingProvider {
  readonly kind = "bitwarden"
  private readonly logins: LoginSummary[] = [
    { id: "item-1", username: "someone", title: "Example" },
  ]

  ownsVault(vaultId: string): boolean {
    return vaultId === VAULT.id
  }

  async vaults(): Promise<VaultInfo[]> {
    return [VAULT]
  }

  async allItems(_vaultId: string) {
    return { logins: this.logins, notes: [] }
  }
}

const noVaults = { ownsVault: () => false, vaults: async () => [] }

describe("Providers.search", () => {
  it("searches only the selected vault or provider, including secure notes", async () => {
    const other = { ...VAULT, id: vaultIdOf("other") }
    const apple: VaultInfo = { ...VAULT, id: "apple", kind: "apple" }
    const { providers } = fakeProviders(
      [VAULT, other, apple].map((info) => ({ info })),
    )
    const all = [VAULT, other, apple].map((vault) =>
      providers.providerOf(vault.id),
    )
    const offScope = vi.spyOn(providers.providerOf(other.id), "search")
    const native = vi.spyOn(providers.providerOf(apple.id), "search")
    const notes = [{ id: "note", name: "Example" }]
    offScope.mockResolvedValue({ logins: [], notes })
    const vaults = new Providers(all)
    expect(
      (await vaults.search("example.test", VAULT.id)).map((v) => v.id),
    ).toEqual([VAULT.id])
    expect(offScope).not.toHaveBeenCalled()
    expect(await vaults.search("example.test", "absent")).toEqual([])
    const found = await vaults.search("example.test", "bitwarden")
    expect(found).toHaveLength(2)
    expect(found[1]?.notes).toEqual(notes)
    expect(offScope).toHaveBeenCalledOnce()
    expect(native).not.toHaveBeenCalled()
    expect(await vaults.search("example.test")).toHaveLength(3)
    expect(native).toHaveBeenCalledOnce()
  })
})

describe("popup search activity", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    diagnostics.clear()
    diagnostics.setRecording(false)
    return () => {
      diagnostics.setRecording(false)
      diagnostics.clear()
      vi.restoreAllMocks()
    }
  })

  it("traces only the ready vaults in scope, preserving the original call shape while disabled", async () => {
    const locked: VaultInfo = { ...VAULT, id: "locked", status: "locked" }
    const { providers } = fakeProviders(
      [VAULT, locked, appleVault].map((info) => ({ info })),
    )
    const selected = providers.providerOf(VAULT.id)
    const other = providers.providerOf(appleVault.id)
    const idle = providers.providerOf(locked.id)
    const search = vi.spyOn(selected, "search").mockResolvedValue({
      logins: [],
      notes: [{ id: "private-id", name: "private-note" }],
    })
    const excluded = vi.spyOn(other, "search")
    const unavailable = vi.spyOn(idle, "search")
    const all = new Providers([selected, other, idle])
    const request = vi.spyOn(all, "search")
    const handle = popupItemHandlers(all)["popup.search"].handle
    const fields = { query: "private-query", scope: "bitwarden" }
    await handle(fields, { kind: "popup" })
    expect(request.mock.calls[0]).toStrictEqual([fields.query, fields.scope])
    expect(search.mock.calls[0]).toStrictEqual([VAULT.id, fields.query])
    expect(diagnostics.snapshot.entries).toEqual([])
    diagnostics.setRecording(true)
    const found = await handle(fields, { kind: "popup", activityId: 86 })
    expect(found).toHaveLength(2)
    expect(found[0]?.notes).toHaveLength(1)
    expect(excluded).not.toHaveBeenCalled()
    expect(unavailable).not.toHaveBeenCalled()

    expect(diagnostics.snapshot.entries).toMatchObject([
      {
        parentId: 86,
        channel: "match",
        source: "bitwarden",
        operation: "vault.search",
        result: { logins: 0, notes: 1, matches: 1 },
      },
    ])
    expect(JSON.stringify(diagnostics.snapshot)).not.toContain("private-")
  })

  it("passes the Apple search ID to both helper listings only for normalized site queries", async () => {
    const apple = new AppleProvider()
    vi.spyOn(apple, "vaults").mockResolvedValue([appleVault])
    vi.spyOn(apple.helper, "ensureConnected").mockResolvedValue()
    vi.spyOn(apple.helper, "capabilities", "get").mockReturnValue(
      new HelperCapabilities({ canFillOneTimeCodes: true }),
    )
    const send = vi
      .spyOn(apple.helper, "query")
      .mockImplementation(async ({ cmd }) =>
        cmd === Cmd.GetLoginNamesForUrl
          ? {
              STATUS: 0,
              Entries: [{ USR: "private-user", sites: ["example.test"] }],
            }
          : { STATUS: 3 },
      )
    const logins = vi.spyOn(apple, "logins")
    const handle = popupItemHandlers(new Providers([apple]))["popup.search"]
      .handle
    diagnostics.setRecording(true)
    const empty = await handle(
      { query: "private text" },
      { kind: "popup", activityId: 100 },
    )
    expect(empty[0]?.logins).toEqual([])
    expect(logins).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    const query =
      "https://private-name:private-password@example.test:8443/sign/in?private-query#private-fragment"
    const found = await handle({ query }, { kind: "popup", activityId: 101 })
    expect(found[0]?.logins).toMatchObject([{ username: "private-user" }])
    expect(
      send.mock.calls.map(([command]) => command.cmd).sort((a, b) => a - b),
    ).toEqual([Cmd.GetLoginNamesForUrl, Cmd.GetOneTimeCodes])
    const rows = diagnostics.snapshot.entries
    const entries = rows.filter((entry) => entry.operation === "vault.search")
    const steps = rows.filter((entry) => entry.parentId === entries[0]?.id)
    expect(steps.map((step) => step.operation).sort()).toEqual([
      "apple.codes",
      "apple.hosts",
      "apple.list",
      "apple.list",
      "apple.merge",
    ])
    expect(steps.every((step) => step.level === "TRACE")).toBe(true)
    expect(JSON.stringify(rows)).not.toMatch(/private|matchedLogins/)

    expect(entries).toMatchObject([
      {
        operation: "vault.search",
        parentId: 101,
        source: "apple",
        result: {
          siteQuery: true,
          url: "https://example.test:8443/sign/in",
          hosts: 1,
          matches: 1,
          logins: 1,
          notes: 0,
        },
      },
      {
        operation: "vault.search",
        parentId: 100,
        source: "apple",
        result: { siteQuery: false, logins: 0, notes: 0, matches: 0 },
      },
    ])
    expect(entries[1]?.result).not.toHaveProperty("url")
    expect(logins.mock.calls[0]?.[2]?.trace?.id).toBe(entries[0]?.id)
    expect(JSON.stringify(entries)).not.toMatch(/private|matchedLogins|params/)

    for (const [request, body, options] of send.mock.calls) {
      expect(request).not.toHaveProperty("parentId")
      expect(body).not.toHaveProperty("parentId")
      expect(options).toStrictEqual({
        timeoutMs: 15000,
        parentId: entries[0]?.id,
      })
    }
  })
})

describe("Providers.allItems", () => {
  it("lists a whole vault through its provider", async () => {
    const providers = new Providers([
      noVaults,
      new ListingProvider(),
    ] as unknown as VaultProvider[])
    const [view] = await providers.allItems()
    expect(view?.error).toBeUndefined()
    expect(view?.logins.map((login) => login.id)).toEqual(["item-1"])
  })

  it("gives the code of the error a vault failed to list with, when the error has one", async () => {
    const failing = (error: Error) =>
      new Providers([
        {
          ownsVault: (vaultId: string) => vaultId === VAULT.id,
          vaults: async () => [VAULT],
          allItems: async () => {
            throw error
          },
        },
      ] as unknown as VaultProvider[])

    const [offline] = await failing(
      new VaultError("Failed to fetch", "network"),
    ).allItems()
    expect(offline).toMatchObject({
      status: "ready",
      error: "Failed to fetch",
      errorCode: "network",
    })
    const [broken] = await failing(new TypeError("x is undefined")).allItems()
    expect(broken?.error).toBe("x is undefined")
    expect(broken).not.toHaveProperty("errorCode")
  })
})

describe("Providers.loginsForPage", () => {
  beforeEach(() => fakeBrowser.reset())

  it("marks a vault that is not open when it keeps logins for the page", async () => {
    const locked: VaultInfo = {
      id: "apple",
      kind: "apple",
      label: "Passwords",
      status: "locked",
    }
    const provider = {
      ownsVault: (vaultId: string) => vaultId === locked.id,
      vaults: async () => [locked],
      keepsLoginsFor: async (_vaultId: string, page: URL) =>
        page.hostname === "github.com",
    }
    const providers = new Providers([provider] as unknown as VaultProvider[])
    const [kept] = await providers.loginsForPage(
      new URL("https://github.com/login"),
    )
    const [other] = await providers.loginsForPage(
      new URL("https://example.com/"),
    )
    expect(kept?.keepsPageLogins).toBe(true)
    expect(other?.keepsPageLogins).toBeUndefined()
  })
})

describe("Providers.vaults", () => {
  it("says which vaults keep folders by whether their provider creates them", async () => {
    const passwords: VaultInfo = {
      id: "apple",
      kind: "apple",
      label: "Passwords",
      status: "ready",
    }
    const providers = new Providers([
      { ownsVault: () => false, vaults: async () => [passwords] },
      {
        ownsVault: () => false,
        vaults: async () => [VAULT],
        createFolder: async () => ({ id: "folder", name: "Work" }),
      },
    ] as unknown as VaultProvider[])
    const listed = await providers.vaults()
    expect(listed.map((vault) => [vault.id, vault.keepsFolders])).toEqual([
      [passwords.id, false],
      [VAULT.id, true],
    ])
  })
})

describe("optional provider capabilities", () => {
  beforeEach(() => fakeBrowser.reset())

  const other: VaultInfo = { ...VAULT, kind: "apple", id: "apple" }
  function sources() {
    const { providers } = fakeProviders([{ info: VAULT }, { info: other }])
    return [
      providers.providerOf(VAULT.id),
      providers.providerOf(other.id),
    ] as const
  }

  it("combines reports from participating providers and skips unsupported actions", async () => {
    const [first, second] = sources()
    const syncAll = vi.fn(async () => {})
    const report = {
      weak: [],
      reused: [],
      insecureHttp: [],
      conflicts: [],
      totalChecked: 2,
    }
    const providers = new Providers([
      { ...first, securityAudit: async () => report, syncAll },
      {
        ...second,
        securityAudit: async () => ({ ...report, totalChecked: 3 }),
      },
    ])
    await providers.syncAll()
    expect(syncAll).toHaveBeenCalledOnce()
    expect(await providers.securityAudit()).toEqual({
      ...report,
      totalChecked: 5,
    })
    expect(await new Providers([first, second]).securityAudit()).toEqual({
      ...report,
      totalChecked: 0,
    })
  })

  it("limits passkey lookup to eligible vaults and checks access again on selection", async () => {
    const [first, second] = sources()
    const webAuthn = (vault: VaultInfo) => ({
      hasConfiguredAccounts: async () => true,
      passkeysForRp: vi.fn(async () => ({
        passkeys: [],
        lockedVaults: [vault],
      })),
      passkeySaveTargets: vi.fn(async () => ({
        saveTargets: [],
        lockedVaults: [vault],
      })),
      signPasskey: vi.fn(async () => {
        throw new Error("sign")
      }),
      createPasskey: vi.fn(async () => {
        throw new Error("create")
      }),
    })
    const one = webAuthn(VAULT)
    const two = webAuthn(other)
    const providers = new Providers([
      { ...first, webAuthn: one },
      { ...second, webAuthn: two },
    ])
    const page = new URL("https://example.com")
    const restrict = (id: string) =>
      updateSettings({
        sites: [{ site: page.hostname, rules: [], behavior: { vaults: [id] } }],
      })
    expect((await providers.passkeySaveTargets(page)).lockedVaults).toEqual([
      VAULT,
      other,
    ])
    await restrict(other.id)
    expect(
      (await providers.passkeysForPage(page, page.hostname, [])).lockedVaults,
    ).toEqual([other])
    expect(one.passkeysForRp).not.toHaveBeenCalled()
    expect(two.passkeysForRp).toHaveBeenCalledWith(page.hostname, [], [other])
    await restrict(VAULT.id)
    const request = {
      rpId: page.hostname,
      origin: page.origin,
      challenge: "AA",
      allowCredentials: [],
      crossOrigin: false,
    }
    await expect(
      providers.signPasskey(page, other.id, "login", "credential", request),
    ).rejects.toMatchObject({ code: "unknownVault" })
    expect(two.signPasskey).not.toHaveBeenCalled()
    expect(one.signPasskey).not.toHaveBeenCalled()
  })
})
