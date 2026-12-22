import { expect, it } from "vitest"
import type { VaultView } from "@/background/api"
import { vaultsMatchingFilter, vaultsWithUsernames } from "./menu-filter"

const ready: VaultView = {
  id: "work",
  label: "Work",
  kind: "bitwarden",
  status: "ready",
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

it("restricts a field query to usernames in ready vaults without errors", () => {
  const vaults = [ready, locked, { ...ready, id: "error", error: "offline" }]
  expect(vaultsWithUsernames(vaults, "cafe")).toEqual([])
  expect(vaultsWithUsernames(vaults, "alice")).toEqual([
    { ...ready, logins: [ready.logins[0]] },
  ])
})
