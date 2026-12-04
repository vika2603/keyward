import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AccountSummary } from "@/lib/providers/bitwarden/bitwarden-provider"
import type { LoginSummary } from "@/lib/providers/types"
import { masterPasswordLogins, unlockFromVault } from "./master-password"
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
  return { id, username, title: "vault.example.net" }
}

/** Passwords keeping the account's own login beside another one of the same site. */
const passwords = {
  info: appleVault,
  logins: [login("admin", "admin"), login("own", " someone@example.com")],
  credential: { username: "someone@example.com", password: "kept-master" },
}

beforeEach(resetBackground)

describe("masterPasswordLogins", () => {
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

describe("unlockFromVault", () => {
  const bitwarden = { unlock: vi.fn(async () => {}) }

  it("unlocks the account with the password the vault gives for its login", async () => {
    const { providers, calls } = fakeProviders([passwords])
    await unlockFromVault(providers, bitwarden, account, appleVault.id, "own")
    expect(calls.credential).toHaveBeenCalledWith(
      appleVault.id,
      "own",
      WEB_VAULT,
    )
    expect(bitwarden.unlock).toHaveBeenCalledWith("a", "kept-master")
  })

  it("asks no vault for a login that is not kept for the account", async () => {
    const { providers, calls } = fakeProviders([passwords])
    await expect(
      unlockFromVault(providers, bitwarden, account, appleVault.id, "admin"),
    ).rejects.toMatchObject({ code: "notFound" })
    expect(calls.credential).not.toHaveBeenCalled()
    expect(bitwarden.unlock).not.toHaveBeenCalled()
  })

  it("leaves the account locked when the login has no password", async () => {
    const { providers } = fakeProviders([
      { ...passwords, credential: { username: account.email, password: "" } },
    ])
    await expect(
      unlockFromVault(providers, bitwarden, account, appleVault.id, "own"),
    ).rejects.toMatchObject({ code: "noPassword" })
    expect(bitwarden.unlock).not.toHaveBeenCalled()
  })
})
