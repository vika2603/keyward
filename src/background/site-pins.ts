import { storage } from "wxt/utils/storage"
import { sha256, utf8 } from "@/lib/bytes"
import { serialQueue } from "@/lib/serial-queue"
import type { VaultView } from "./api"

export const pins = storage.defineItem<string[]>("local:sitePins", {
  fallback: [],
})
const write = serialQueue()

// Passwords embeds the username in its ID. Keep only a fingerprint on disk.
async function pinKey(host: string, vaultId: string, loginId: string) {
  return (
    await sha256(utf8(JSON.stringify([host, vaultId, loginId])))
  ).toBase64()
}
export function setPinned(
  host: string,
  vaultId: string,
  loginId: string,
  pinned: boolean,
) {
  return write(async () => {
    const key = await pinKey(host, vaultId, loginId)
    const next = (await pins.getValue()).filter((item) => item !== key)
    if (pinned) next.push(key)
    await pins.setValue(next)
  })
}

/** Mark matches only. Search results and whole-vault browsing keep their own order. */
export async function withSitePins(
  views: VaultView[],
  host: string,
): Promise<VaultView[]> {
  const keys = new Set(await pins.getValue())
  return Promise.all(
    views.map(async (vault) => {
      if (!vault.logins.length) return vault
      if (!keys.size)
        return {
          ...vault,
          logins: vault.logins.map((login) => ({ ...login, pinnedFor: host })),
        }
      const logins = await Promise.all(
        vault.logins.map(async (login) => ({
          ...login,
          pinnedFor: host,
          pinned: keys.has(await pinKey(host, vault.id, login.id)),
        })),
      )
      return {
        ...vault,
        logins: logins.sort((a, b) => Number(b.pinned) - Number(a.pinned)),
      }
    }),
  )
}
