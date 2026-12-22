import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { vaultIdOf } from "@/lib/providers/bitwarden/vault-id"
import {
  type LoginSummary,
  VaultError,
  type VaultInfo,
  type VaultProvider,
} from "@/lib/providers/types"
import { updateSettings } from "@/lib/settings"
import { Providers } from "./providers"
import { fakeProviders } from "./test-support"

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
