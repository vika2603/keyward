import { storage } from "wxt/utils/storage"
import { sha256, utf8 } from "@/lib/bytes"
import { serialQueue } from "@/lib/serial-queue"
import { rankSiteLogins } from "@/lib/settings"
import type { VaultView } from "./api"
import { recentFills } from "./recent-fills"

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

// Find the most recent fill even if its vault is locked or the login is no longer listed.
async function siteKey(host: string) {
  return (await sha256(utf8(host))).toBase64()
}

type Usage = { site: string; key: string; score: number; last: number }
const usage = storage.defineItem<Usage[]>("local:siteUsage", { fallback: [] })
const DAY = 86_400_000

// Halve the weight of old fills every two weeks so a new account can overtake an old one.
function weight(entry: Usage, now: number) {
  return entry.score * 0.5 ** (Math.max(0, now - entry.last) / (14 * DAY))
}

export function setSiteRanking(enabled: boolean) {
  return write(async () => {
    await rankSiteLogins.setValue(enabled)
    if (!enabled) await usage.removeValue()
  })
}

export function recordSiteUse(host: string, vaultId: string, loginId: string) {
  return write(async () => {
    if (!(await rankSiteLogins.getValue())) return
    const key = await pinKey(host, vaultId, loginId)
    const entries = await usage.getValue()
    const previous = entries.find((entry) => entry.key === key)
    const last = Date.now()
    const score = 1 + (previous ? weight(previous, last) : 0)
    const others = entries.filter(
      (entry) => entry.key !== key && last - entry.last < 90 * DAY,
    )
    await usage.setValue([
      { site: await siteKey(host), key, score, last },
      ...others.slice(0, 255),
    ])
  })
}

/**
 * Rank existing matches within each vault. The vaults keep their places, and whole-vault browsing
 * and search their own order.
 */
export async function withSitePins(
  views: VaultView[],
  host: string,
): Promise<VaultView[]> {
  const [pinned, enabled] = await Promise.all([
    pins.getValue(),
    rankSiteLogins.getValue(),
  ])
  const keys = new Set(pinned)
  const entries = enabled ? await usage.getValue() : []
  const now = Date.now()
  let lastKey: string | undefined
  if (entries.length) {
    const site = await siteKey(host)
    lastKey = entries.find(
      (entry) => entry.site === site && now - entry.last < 90 * DAY,
    )?.key
  }
  if (!lastKey) {
    const last = (await recentFills("list")).entries.find(
      (entry) => entry.host === host,
    )
    if (last) lastKey = await pinKey(host, last.vaultId, last.loginId)
  }
  const scores = new Map(
    entries
      .filter((entry) => now - entry.last < 90 * DAY)
      .map((entry) => [entry.key, weight(entry, now)]),
  )
  return Promise.all(
    views.map(async (vault) => {
      if (!vault.logins.length) return vault
      if (!keys.size && !scores.size && !lastKey)
        return {
          ...vault,
          logins: vault.logins.map((login) => ({ ...login, pinnedFor: host })),
        }
      const ranked = await Promise.all(
        vault.logins.map(async (login) => {
          const key = await pinKey(host, vault.id, login.id)
          return {
            login: {
              ...login,
              pinnedFor: host,
              pinned: keys.has(key),
              ...(key === lastKey ? { lastUsed: true } : {}),
            },
            score: scores.get(key) ?? 0,
          }
        }),
      )
      ranked.sort(
        (a, b) =>
          Number(b.login.pinned) - Number(a.login.pinned) || b.score - a.score,
      )
      return { ...vault, logins: ranked.map((entry) => entry.login) }
    }),
  )
}
