import type { LoginSummary, VaultInfo } from "@/lib/providers/types"
import type { VaultView } from "./api"
import { markRecent, type RecentSignIn } from "./recent-usernames"

const MAX_LOGINS = 20

/** Chrome substitutes the page selection for %s in native menu titles. */
function text(value: string): string {
  return value.trim().replace(/\s+/g, " ").replaceAll("%s", "％s")
}

function heading(vault: VaultInfo, accounts: VaultInfo[]): string {
  if (vault.kind === "apple") return "Passwords"
  const [name, server] = vault.labelLines ?? [vault.label]
  let label = server ?? name ?? vault.label
  if (
    server &&
    accounts.some(
      (other) => other.id !== vault.id && other.labelLines?.[1] === server,
    )
  )
    label = vault.label
  if (accounts.length === 1 && !server && label.includes("@"))
    return "Bitwarden"
  return `Bitwarden · ${text(label)}`
}

export function canEditLogin(vault: VaultInfo, login: LoginSummary): boolean {
  return vault.kind === "apple"
    ? !!login.canUpdatePassword
    : !login.grouping?.collectionReadOnly
}

function loginName(login: LoginSummary, host: string, showHost: boolean) {
  const title = text(login.title)
  const user = text(login.username)
  const site = login.host?.toLowerCase()
  const custom =
    title && ![user.toLowerCase(), site, host].includes(title.toLowerCase())
  const parts = [
    custom ? title : "",
    user,
    site && (site !== host || showHost) ? site : "",
  ]
  return (
    [...new Set(parts.filter(Boolean))].join(" · ") || title || site || host
  )
}

function rank(login: LoginSummary, host: string) {
  if (login.recent) return 0
  if (login.pinned) return 1
  if (login.host?.toLowerCase() === host) return 2
  return login.favorite ? 3 : 4
}

/** Keep vault order stable. Reserve room for later accounts even on sites with many logins. */
export function loginMenuGroups(
  vaults: VaultView[],
  host: string,
  recent: RecentSignIn | null,
) {
  const accounts = vaults.filter((vault) => vault.kind === "bitwarden")
  const ready = vaults.filter(
    (vault) => vault.status === "ready" && !vault.error && vault.logins.length,
  )
  const ranked = markRecent(ready, recent)
  const groups = ready.map((vault) => {
    const logins = ranked.find((group) => group.id === vault.id)?.logins ?? []
    return {
      vault,
      logins: [...logins].sort((a, b) => rank(a, host) - rank(b, host)),
      count: 0,
    }
  })
  const total = groups.reduce((sum, group) => sum + group.logins.length, 0)
  let remaining = Math.min(total, MAX_LOGINS)
  while (remaining) {
    for (const group of groups) {
      if (remaining && group.count < group.logins.length) {
        group.count++
        remaining--
      }
    }
  }
  // Show both hosts for namesakes, even when one is the current page.
  const names = new Set<string>()
  const repeated = new Set<string>()
  for (const { logins, count } of groups) {
    for (const login of logins.slice(0, count)) {
      const name = login.username.trim().toLowerCase()
      if (name && names.has(name)) repeated.add(name)
      names.add(name)
    }
  }
  return {
    groups: groups
      .filter((group) => group.count)
      .map(({ vault, logins, count }) => ({
        title: heading(vault, accounts),
        entries: logins.slice(0, count).map((login) => ({
          vaultId: vault.id,
          loginId: login.id,
          username: login.username,
          name: loginName(
            login,
            host,
            repeated.has(login.username.trim().toLowerCase()),
          ),
          hasCode: !!login.hasCode,
          pinned: !!login.pinned,
          editable: canEditLogin(vault, login),
        })),
      })),
    locked: vaults
      .filter((vault) => vault.status === "locked" && !vault.needsSetup)
      .map((vault) => ({
        vaultId: vault.id,
        kind: vault.kind,
        title: heading(vault, accounts),
      })),
    overflow: total > MAX_LOGINS,
    canAdd: vaults.some((vault) => vault.status === "ready" && !vault.error),
  }
}

export type MenuGroups = ReturnType<typeof loginMenuGroups>
export type MenuEntry = MenuGroups["groups"][number]["entries"][number]
