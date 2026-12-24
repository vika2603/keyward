import { storage } from "wxt/utils/storage"
import { VaultError } from "@/lib/providers/types"
import { changePasswordUrlFor } from "@/lib/security-check"
import { siteDomainOf } from "@/lib/site"
import type { VaultView } from "./api"

type Change = { site: string; vaultId: string; loginId: string; until: number }
const key = (tabId: number): `session:${string}` => `session:change.${tabId}`

export async function beginChange(
  vaultId: string,
  loginId: string,
  host: string,
) {
  const url = changePasswordUrlFor(host)
  if (!url) throw new VaultError("No change page", "invalidInput")
  const tab = await browser.tabs.create({ url })
  if (tab.id === undefined) return
  await storage.setItem<Change>(key(tab.id), {
    site: siteDomainOf(host),
    vaultId,
    loginId,
    until: Date.now() + 600_000,
  })
}
export function endChange(tabId: number) {
  return storage.removeItem(key(tabId))
}

export async function activeChange(tabId: number, page: URL) {
  const change = await storage.getItem<Change>(key(tabId))
  if (
    !change ||
    page.protocol !== "https:" ||
    change.site !== siteDomainOf(page.hostname) ||
    Date.now() >= change.until
  )
    return null
  return change
}

/**
 * Marks the login whose password is being changed and puts it first in its vault. Only promote an
 * existing page match. A redirect never grants a new fill destination.
 */
export async function changeFirst(
  views: VaultView[],
  tabId: number,
  page: URL,
) {
  const change = await activeChange(tabId, page)
  if (!change) return views
  return views.map((view) => {
    if (view.id !== change.vaultId) return view
    const login = view.logins.find((item) => item.id === change.loginId)
    if (!login) return view
    const others = view.logins.filter((item) => item !== login)
    return { ...view, logins: [{ ...login, changing: true }, ...others] }
  })
}
