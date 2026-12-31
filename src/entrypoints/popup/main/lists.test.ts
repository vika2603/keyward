import { describe, expect, it } from "vitest"
import type { VaultView } from "@/background/api"
import { bitwardenAccount } from "@/lib/providers/test-support"
import type { VaultStatus } from "@/lib/providers/types"
import { mainLists } from "./lists"

function appleVault(status: VaultStatus): VaultView {
  return { id: "apple", kind: "apple", label: "", status, logins: [] }
}

function bitwardenVault(status: VaultStatus): VaultView {
  return {
    ...bitwardenAccount("bitwarden:work", "work@example.com", status),
    logins:
      status === "ready"
        ? [{ id: "w1", username: "octocat", title: "GitHub" }]
        : [],
  }
}

const noSearch = { results: null, allItems: null, query: "" }

describe("mainLists", () => {
  it("gives Passwords a large card while it needs setup", () => {
    const lists = mainLists({
      ...noSearch,
      vaults: [
        { ...appleVault("unavailable"), needsSetup: true },
        bitwardenVault("locked"),
      ],
      tab: "all",
    })
    expect(lists.locked.map((vault) => vault.kind)).toEqual([
      "apple",
      "bitwarden",
    ])
    expect(lists.listed).toEqual([])
  })

  it("shows every vault once locking hides the tabs", () => {
    const lists = mainLists({
      ...noSearch,
      vaults: [appleVault("locked"), bitwardenVault("locked")],
      tab: "bitwarden",
    })
    expect(lists.locked.map((vault) => vault.kind)).toEqual([
      "apple",
      "bitwarden",
    ])
    expect(lists.activeTab).toBe("all")
  })

  it("uses the selected provider's availability while a search is pending or another provider is locked", () => {
    const apple = appleVault("ready")
    const locked = bitwardenVault("locked")
    const input = {
      ...noSearch,
      query: "sample",
      vaults: [apple, locked],
    }
    const pending = mainLists({ ...input, tab: "apple" })
    expect(pending.scopeReady).toBe(true)
    expect(pending.search).toBe("sample")
    expect(pending.shown).toEqual([])
    const other = mainLists({ ...input, tab: "bitwarden" })
    expect(other.anyVaultReady).toBe(true)
    expect(other.scopeReady).toBe(false)
    expect(other.search).toBe("")
    expect(other.locked).toEqual([locked])
  })

  it("keeps the whole-vault browser open while searching a single provider", () => {
    const ready = bitwardenVault("ready")
    const lists = mainLists({
      vaults: [appleVault("ready"), ready],
      results: [ready],
      allItems: [ready],
      query: "git",
      tab: "bitwarden",
    })
    expect(lists.browsing).toBe(true)
    expect(lists.search).toBe("git")
  })

  it("keeps the Bitwarden account scope out of This site and Passwords", () => {
    const work = bitwardenVault("ready")
    const home = {
      ...work,
      id: "home",
      label: "Home",
      notes: [{ id: "n", name: "Wi-Fi" }],
    }
    const vaults = [appleVault("ready"), work, home]
    const input = {
      ...noSearch,
      vaults,
      allItems: [work, home],
      accountId: work.id,
    }
    const selected = mainLists({ ...input, tab: "bitwarden" })
    expect(selected.providerKinds).toEqual(["apple", "bitwarden"])
    expect(selected.shown).toEqual([work])
    expect(selected.filterable).toEqual([work])
    expect(selected.kindVaults).toEqual([work, home])
    expect(selected.siteItemCount).toBe(1)
    expect(mainLists({ ...input, tab: "all" }).shown).toEqual(vaults)
    expect(mainLists({ ...input, tab: "apple" }).accounts).toEqual([])
    expect(
      mainLists({ ...input, tab: "bitwarden", accountId: "removed" })
        .filterable,
    ).toEqual([work, home])
  })

  it("hides a newly locked account even if its item snapshot has not refreshed", () => {
    const work = bitwardenVault("ready")
    const home = { ...work, id: "home", label: "Home" }
    const locked = bitwardenVault("locked")
    const input = {
      ...noSearch,
      tab: "all" as const,
      allItems: [work, home],
      accountId: work.id,
    }
    const selected = mainLists({ ...input, vaults: [locked, home] })
    expect(selected.scopeReady).toBe(false)
    expect(selected.locked).toEqual([locked])
    expect(selected.filterable).toEqual([])
    const allLocked = mainLists({
      ...input,
      vaults: [locked, { ...home, status: "locked", logins: [] }],
    })
    expect(allLocked.locked).toHaveLength(2)
  })
})
