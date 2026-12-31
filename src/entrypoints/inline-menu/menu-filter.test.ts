import { expect, it } from "vitest"
import type { VaultView } from "@/background/api"
import { bitwardenAccount } from "@/lib/providers/test-support"
import { vaultsMatchingFilter, vaultsWithUsernames } from "./menu-filter"

const ready: VaultView = {
  ...bitwardenAccount("work", "Work"),
  logins: [
    { id: "1", title: "Café", username: "Alice", host: "example.org" },
    { id: "2", title: "Home", username: "Bob" },
  ],
}
const locked: VaultView = {
  ...ready,
  id: "locked",
  status: "locked",
  logins: [],
}

it("matches a menu query across title, username and host while keeping locked vaults", () => {
  const filtered = vaultsMatchingFilter([ready, locked], "example ALICE cafe")
  expect(filtered).toEqual([{ ...ready, logins: [ready.logins[0]] }, locked])
  expect(vaultsMatchingFilter([ready, locked], "missing")).toEqual([locked])
  expect(ready.logins).toHaveLength(2)
})

it("matches a secondary site only in the menu's own filter", () => {
  const login = {
    id: "router",
    title: "Router",
    username: "Alice",
    host: "router.example.test",
    hosts: ["router.example.test", "192.0.2.10"],
  }
  const vault: VaultView = {
    ...ready,
    kind: "apple",
    logins: [login, ...ready.logins],
  }
  expect(vaultsMatchingFilter([vault], "Alice 192.0.2.10")).toEqual([
    { ...vault, logins: [login] },
  ])
  expect(vaultsWithUsernames([vault], "192.0.2.10")).toEqual([])
})

it("restricts a field query to usernames in ready vaults without errors", () => {
  const vaults = [ready, locked, { ...ready, id: "error", error: "offline" }]
  expect(vaultsWithUsernames(vaults, "cafe")).toEqual([])
  expect(vaultsWithUsernames(vaults, "alice")).toEqual([
    { ...ready, logins: [ready.logins[0]] },
  ])
})
