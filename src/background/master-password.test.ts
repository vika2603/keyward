import { beforeEach, describe, expect, it, vi } from "vitest"
import { AppleProvider } from "@/lib/providers/apple/apple-provider"
import { Cmd } from "@/lib/providers/apple/protocol"
import type { AccountSummary } from "@/lib/providers/bitwarden/bitwarden-provider"
import { type LoginSummary, VaultError } from "@/lib/providers/types"
import { siteDomainOf } from "@/lib/site"
import {
  masterPasswordLogins,
  pairableMasterPasswordVaults,
  passwordsAvailability,
  passwordsLogins,
  signInFromPasswords,
  unlockFromVault,
} from "./master-password"
import { Providers } from "./providers"
import { setPinned } from "./site-pins"
import {
  accountVault,
  appleVault,
  fakeProviders,
  resetBackground,
} from "./test-support"

/** An account on a self-hosted server, locked, whose vault is `accountVault`. */
const account: AccountSummary = {
  id: "a",
  vaultId: accountVault.id,
  email: "Someone@Example.com",
  server: "https://vault.example.net",
  name: "",
  label: "someone@example.com",
  labelLines: ["someone@example.com"],
  unlocked: false,
}
const WEB_VAULT = new URL("https://vault.example.net")

function login(id: string, username: string): LoginSummary {
  return { id, username, title: "vault.example.net", host: "vault.example.net" }
}

/** Passwords keeping the account's own login beside another one of the same site. */
const passwords = {
  info: appleVault,
  logins: [login("admin", "admin"), login("own", " someone@example.com")],
  credential: { username: "someone@example.com", password: "kept-master" },
}

/**
 * Passwords as its helper answers for these records: a listing or a read for a host gives every
 * record with a site on the same registrable domain.
 */
function passwordsApp(saved: { USR: string; PWD: string; sites: string[] }[]) {
  const apple = new AppleProvider()
  vi.spyOn(apple, "vaults").mockResolvedValue([appleVault])
  vi.spyOn(apple.helper, "ensureConnected").mockResolvedValue()
  vi.spyOn(apple.helper, "query").mockImplementation(async (request, query) => {
    const asked: { URL?: unknown; USR?: unknown } = query
    const reads = request.cmd === Cmd.GetPasswordForLoginName
    const domain = siteDomainOf(String(asked.URL))
    const Entries = saved
      .filter(({ sites }) =>
        sites.some((site) => siteDomainOf(site) === domain),
      )
      .filter(({ USR }) => !reads || USR === asked.USR)
      .map((entry) => (reads ? entry : { ...entry, PWD: "Not Included" }))
    return { STATUS: 0, Entries }
  })
  return new Providers([apple])
}

beforeEach(resetBackground)

describe("masterPasswordLogins", () => {
  it("offers a repeated login ID only once, without a redundant service label", async () => {
    const own = login("own", account.email)
    const { providers } = fakeProviders([{ ...passwords, logins: [own, own] }])
    const choices = await masterPasswordLogins(providers, account)
    expect(choices.map(({ loginId }) => loginId)).toEqual(["own"])
    expect(choices[0]?.title).toBeUndefined()
  })

  it("distinguishes identically titled logins independent of their ranking", async () => {
    const logins = ["b", "a"].map((id) => login(id, account.email))
    const { providers } = fakeProviders([{ ...passwords, logins }])
    const labels = async () =>
      (await masterPasswordLogins(providers, account)).map(
        ({ loginId, title }) => [loginId, title],
      )
    const choices = await labels()
    expect(choices).toEqual([
      ["b", "#2 · vault.example.net"],
      ["a", "#1 · vault.example.net"],
    ])
    logins.reverse()
    expect(await labels()).toEqual(choices.reverse())
  })

  it("omits an untitled Apple service the helper cannot select alongside its named twin", async () => {
    const common = {
      USR: account.email,
      sites: [WEB_VAULT.host],
      PWD: "fixture",
    }
    const named = { ...common, customTitle: WEB_VAULT.host }
    const providers = passwordsApp([common, named])
    const choices = await masterPasswordLogins(providers, account)
    expect(choices).toHaveLength(1)
    expect(choices[0]?.title).toBeUndefined()
    expect(await passwordsLogins(providers, account.server)).toEqual([
      {
        loginId: choices[0]?.loginId,
        host: WEB_VAULT.host,
        email: account.email,
      },
    ])
  })

  it("gives the login a ready vault keeps for the account's web vault under its email address", async () => {
    const { providers } = fakeProviders([passwords])
    const listed = vi.spyOn(providers, "loginsForPage")
    expect(await masterPasswordLogins(providers, account)).toEqual([
      {
        vaultId: appleVault.id,
        loginId: "own",
        kind: "apple",
        label: "Passwords",
      },
    ])
    expect(listed).toHaveBeenCalledWith(WEB_VAULT, { passive: true })
  })

  it("ignores a same-email login saved only for another self-hosted service", async () => {
    const sibling = {
      ...login("files", account.email),
      host: "files.example.net",
    }
    const { providers } = fakeProviders([{ ...passwords, logins: [sibling] }])
    expect(await masterPasswordLogins(providers, account)).toEqual([])
  })

  it("looks an account of bitwarden.com up under its web vault", async () => {
    const { providers } = fakeProviders([passwords])
    const listed = vi.spyOn(providers, "loginsForPage")
    await masterPasswordLogins(providers, { ...account, server: "" })
    expect(listed).toHaveBeenCalledWith(
      new URL("https://vault.bitwarden.com"),
      { passive: true },
    )
  })

  it("gives none from the account's own vault, from a vault that is not open, or under another user name", async () => {
    const own = { info: accountVault, logins: [login("self", account.email)] }
    const locked = {
      info: { ...appleVault, status: "locked" as const },
      logins: [login("own", account.email)],
    }
    const others = { info: appleVault, logins: [login("admin", "admin")] }
    for (const vault of [own, locked, others]) {
      const { providers } = fakeProviders([vault])
      expect(await masterPasswordLogins(providers, account)).toEqual([])
    }
  })

  it("gives none for an account without an email address, which a login without a user name would match", async () => {
    const { providers } = fakeProviders([
      { info: appleVault, logins: [login("unnamed", "")] },
    ])
    expect(
      await masterPasswordLogins(providers, { ...account, email: "" }),
    ).toEqual([])
  })
})

describe("pairableMasterPasswordVaults", () => {
  const lockedPasswords = { ...appleVault, status: "locked" as const }

  it("gives a vault of another provider that lists nothing until it is paired", async () => {
    const { providers } = fakeProviders([
      { info: lockedPasswords },
      { info: { ...accountVault, status: "locked" } },
    ])
    expect(await pairableMasterPasswordVaults(providers, account)).toEqual([
      { vaultId: appleVault.id, kind: "apple", label: "Passwords" },
    ])
  })

  it("gives none that is open, cannot be reached, or still needs its setup on this Mac", async () => {
    const others = [
      appleVault,
      { ...appleVault, status: "unavailable" as const },
      { ...lockedPasswords, needsSetup: true },
    ]
    for (const info of others) {
      const { providers } = fakeProviders([{ info }, { info: accountVault }])
      expect(await pairableMasterPasswordVaults(providers, account)).toEqual([])
    }
  })

  it("gives no other account of the account's own provider, which only its own master password opens", async () => {
    const other = {
      ...accountVault,
      id: "bitwarden:other",
      status: "locked" as const,
    }
    const { providers } = fakeProviders([
      { info: other },
      { info: { ...accountVault, status: "locked" } },
    ])
    expect(await pairableMasterPasswordVaults(providers, account)).toEqual([])
  })
})

describe("unlockFromVault", () => {
  const unlockVault = vi.fn(async () => {})
  function setup(source = passwords) {
    const result = fakeProviders([
      source,
      { info: { ...accountVault, status: "locked" } },
    ])
    result.providers.providerOf(account.vaultId).unlockVault = unlockVault
    return result
  }

  it("unlocks the account with the password the vault gives for its login", async () => {
    const { providers, calls } = setup()
    await unlockFromVault(providers, account, appleVault.id, "own")
    expect(calls.credential).toHaveBeenCalledWith(
      appleVault.id,
      "own",
      WEB_VAULT,
    )
    expect(unlockVault).toHaveBeenCalledWith(account.vaultId, {
      masterPassword: "kept-master",
    })
  })

  it("asks no vault for a login that is not kept for the account", async () => {
    const { providers, calls } = setup()
    await expect(
      unlockFromVault(providers, account, appleVault.id, "admin"),
    ).rejects.toMatchObject({ code: "notFound" })
    expect(calls.credential).not.toHaveBeenCalled()
    expect(unlockVault).not.toHaveBeenCalled()
  })

  it("honors a lock while Passwords waits for the user", async () => {
    const { providers } = setup()
    let locked = false
    const target = providers.providerOf(account.vaultId)
    target.unlockCheck = () => () => {
      if (locked) throw new VaultError("Locked", "locked")
    }
    vi.spyOn(
      providers.providerOf(appleVault.id),
      "credential",
    ).mockImplementation(async () => {
      locked = true
      return passwords.credential
    })
    await expect(
      unlockFromVault(providers, account, appleVault.id, "own"),
    ).rejects.toMatchObject({ code: "locked" })
    expect(unlockVault).not.toHaveBeenCalled()
  })

  it("stops if the login changes users before the password is read", async () => {
    const { providers } = setup({
      ...passwords,
      credential: { username: "other@example.com", password: "other" },
    })
    await expect(
      unlockFromVault(providers, account, appleVault.id, "own"),
    ).rejects.toMatchObject({ code: "notFound" })
    expect(unlockVault).not.toHaveBeenCalled()
  })

  it("leaves the account locked when the login has no password", async () => {
    const { providers } = setup({
      ...passwords,
      credential: { username: account.email, password: "" },
    })
    await expect(
      unlockFromVault(providers, account, appleVault.id, "own"),
    ).rejects.toMatchObject({ code: "noPassword" })
    expect(unlockVault).not.toHaveBeenCalled()
  })
})

describe("first sign-in from Passwords", () => {
  const server = "https://vault.example.net"
  function setup() {
    const { providers, calls } = fakeProviders([passwords])
    const exact = {
      ...login("exact", account.email),
      host: "vault.example.net",
    }
    const list = vi
      .spyOn(providers.providerOf("apple"), "logins")
      .mockResolvedValue([
        exact,
        { ...exact, id: "parent", host: "example.net" },
        { ...exact, id: "sibling", host: "admin.example.net" },
        { ...exact, id: "nameless", username: "" },
        { ...exact, id: "unknown", host: undefined },
      ])
    const signIn = vi.fn(async () => ({
      kind: "signedIn" as const,
      accountId: "a",
    }))
    const throwIfOvertaken = vi.fn()
    const bitwarden = { signIn, signInOvertakenCheck: () => throwIfOvertaken }
    return { providers, calls, list, signIn, bitwarden, throwIfOvertaken }
  }
  it("says whether Passwords lists the server's accounts, waits for a pairing, or is not to be used", async () => {
    const standing = async (info?: typeof appleVault, at = server) =>
      passwordsAvailability(fakeProviders(info ? [{ info }] : []).providers, at)
    const locked = { ...appleVault, status: "locked" as const }
    expect(await standing(appleVault)).toBe("ready")
    expect(await standing(locked)).toBe("locked")
    expect(await standing({ ...locked, needsSetup: true })).toBe("off")
    expect(await standing({ ...appleVault, status: "unavailable" })).toBe("off")
    expect(await standing()).toBe("off")
    // A server Passwords may not be asked about has nothing to pair for.
    expect(await standing(locked, "http://vault.example.net")).toBe("off")
  })
  it("lists only an exact saved host and reads no secret before selection", async () => {
    const { providers, calls, list } = setup()
    expect(await passwordsLogins(providers, server)).toEqual([
      { loginId: "exact", host: "vault.example.net", email: account.email },
    ])
    expect(list).toHaveBeenCalledWith("apple", WEB_VAULT, {
      passive: true,
      withoutCodes: true,
    })
    expect(calls.credential).not.toHaveBeenCalled()
  })
  it("signs in with the login the unlock reads when several are saved for the server", async () => {
    const email = "someone@example.com"
    const saved = [
      { USR: email, PWD: "master", sites: ["example.org", WEB_VAULT.hostname] },
      { USR: email, PWD: "outdated", sites: [WEB_VAULT.hostname] },
      { USR: email, PWD: "files", sites: ["files.example.net"] },
      { USR: "admin", PWD: "admin", sites: [WEB_VAULT.hostname] },
      { USR: email, PWD: "cloud", sites: ["bitwarden.com"] },
    ]
    const { signIn, bitwarden } = setup()
    const providers = passwordsApp(saved)
    const kept = await masterPasswordLogins(providers, account)
    expect(kept.map((choice) => choice.title)).toEqual([
      "example.org",
      WEB_VAULT.hostname,
    ])
    expect(await passwordsLogins(providers, server)).toEqual(
      kept.map(({ loginId, title }) => ({
        loginId,
        title,
        email,
        host: WEB_VAULT.host,
      })),
    )
    for (const [address, password] of [
      [server, "master"],
      ["", "cloud"],
    ] as const) {
      const [choice] = await passwordsLogins(providers, address)
      await signInFromPasswords(
        providers,
        bitwarden,
        address,
        undefined,
        choice?.loginId ?? "",
      )
      expect(signIn).toHaveBeenLastCalledWith(
        address,
        { email, password },
        undefined,
      )
    }
    expect(
      await passwordsLogins(providers, "https://vault.bitwarden.eu"),
    ).toEqual([])
  })
  it("offers every service with the same email in both flows and keeps the chosen ID after reordering", async () => {
    const saved = ["Mail", "Vault"].map((customTitle) => ({
      USR: account.email,
      sites: [WEB_VAULT.hostname],
      customTitle,
      PWD: `fixture-${customTitle}`,
    }))
    const providers = passwordsApp(saved)
    const rows = (await providers.loginsForPage(WEB_VAULT))[0]?.logins ?? []
    const id = rows[1]?.id ?? ""
    await setPinned(WEB_VAULT.hostname, appleVault.id, id, true)
    const choices = await passwordsLogins(providers, server)
    expect(choices.map((choice) => choice.title)).toEqual(["Vault", "Mail"])
    expect(
      (await masterPasswordLogins(providers, account)).map(
        (choice) => choice.loginId,
      ),
    ).toEqual(choices.map((choice) => choice.loginId))
    saved.reverse()
    const { bitwarden, signIn } = setup()
    await signInFromPasswords(providers, bitwarden, server, undefined, id)
    expect(signIn).toHaveBeenCalledWith(
      server,
      { email: account.email, password: "fixture-Vault" },
      undefined,
    )
  })

  it("passes the chosen secret only to signIn and preserves second step", async () => {
    const { providers, calls, list } = setup()
    list.mockResolvedValue([
      {
        ...login("exact", passwords.credential.username),
        host: "vault.example.net",
      },
    ])
    const pending = {
      kind: "secondStep" as const,
      pending: {
        server,
        email: passwords.credential.username,
        methods: ["authenticator" as const],
      },
    }
    const signIn = vi.fn(async () => pending)
    expect(
      await signInFromPasswords(
        providers,
        { signIn, signInOvertakenCheck: () => () => {} },
        server,
        undefined,
        "exact",
      ),
    ).toBe(pending)
    expect(calls.credential).toHaveBeenCalledWith("apple", "exact", WEB_VAULT)
    expect(signIn).toHaveBeenCalledWith(
      server,
      { email: passwords.credential.username, password: "kept-master" },
      undefined,
    )
  })
  it("rejects stale choices, a different region, HTTP, and cross-origin endpoint overrides before reading", async () => {
    const { providers, calls, signIn, bitwarden } = setup()
    for (const [destination, endpoints, id] of [
      [server, undefined, "parent"],
      ["", undefined, "exact"],
      ["https://vault.bitwarden.eu", undefined, "exact"],
      ["http://vault.example.net", undefined, "exact"],
      [server, { api: "https://other.example.net/api" }, "exact"],
      [server, { identity: "https://other.example.net/identity" }, "exact"],
    ] as const) {
      await expect(
        signInFromPasswords(providers, bitwarden, destination, endpoints, id),
      ).rejects.toMatchObject({ code: "notFound" })
    }
    expect(calls.credential).not.toHaveBeenCalled()
    expect(signIn).not.toHaveBeenCalled()
  })
  it("signs in no more when another sign-in took over while Passwords asked", async () => {
    const { providers, calls, list, signIn, bitwarden, throwIfOvertaken } =
      setup()
    list.mockResolvedValue([
      {
        ...login("exact", passwords.credential.username),
        host: "vault.example.net",
      },
    ])
    throwIfOvertaken.mockImplementation(() => {
      throw new VaultError("Overtaken", "cancelled")
    })
    await expect(
      signInFromPasswords(providers, bitwarden, server, undefined, "exact"),
    ).rejects.toMatchObject({ code: "cancelled" })
    expect(calls.credential).toHaveBeenCalledTimes(1)
    expect(signIn).not.toHaveBeenCalled()
  })
  it("rechecks vault availability and the selected account", async () => {
    const { providers, calls, signIn, bitwarden } = setup()
    await expect(
      signInFromPasswords(providers, bitwarden, server, undefined, "exact"),
    ).rejects.toMatchObject({ code: "notFound" })
    expect(calls.credential).toHaveBeenCalledTimes(1)
    vi.spyOn(providers, "vaultsForPage").mockResolvedValue([
      { ...appleVault, status: "locked" },
    ])
    expect(await passwordsLogins(providers, server)).toEqual([])
    expect(signIn).not.toHaveBeenCalled()
  })
})
